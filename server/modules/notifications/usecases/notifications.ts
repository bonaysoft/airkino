import { generateUuidV7 } from '@server/kernel/domain/uuidv7'
import { ResourceConflictError, ResourceNotFoundError, ResourceUnavailableError } from '@server/kernel/errors'
import type { SecretSealer, SiteSettings } from '@server/modules/platform'
import type { NotificationRoute } from '@shared/settings'
import {
  MEMBER_NOTIFICATION_EVENTS,
  type MemberNotificationEvent,
  type MemberNotificationInput,
  type MemberNotificationSettings,
  NOTIFICATION_EVENTS,
  NOTIFICATION_REQUESTER_TARGET,
  type NotificationChannel,
  type NotificationChannelConfig,
  type NotificationChannelInput,
  type NotificationChannelKind,
  type NotificationEvent,
  type NotificationRoutes,
  type NotificationTestResult,
  type NotificationWebhookSecret,
} from '@shared/types/notifications'
import {
  DEFAULT_CHANNEL_EVENTS,
  DEFAULT_REQUESTER_EVENTS,
  isMemberEvent,
  maskSecrets,
  mergeChannelConfig,
  mergeEpisodes,
  NEW_EPISODE_WINDOW_MS,
  NotificationConfigError,
  type NotificationPayload,
  normalizeChannelConfig,
  renderNotification,
  splitChannelConfig,
} from '../domain/notifications'
import type { NotificationChannelRecord, NotificationDeliveryRecord, Notifications, NotificationsRepo } from '../ports'

/** What the notification use cases need: the module's own ports, the routes setting and the sealer. */
export type NotificationDeps = Notifications & { siteSettings: SiteSettings; secretSealer?: SecretSealer }

export { NotificationConfigError }

/** A queued delivery: send notification `deliveryId` now. */
export interface NotificationDeliveryMessage {
  type: 'notification_delivery'
  deliveryId: string
  traceparent?: string
  tracestate?: string
}

/** A delivery that failed is tried again this many times in all, five minutes apart. */
const MAX_ATTEMPTS = 3
const RETRY_DELAY_MS = 5 * 60 * 1000
/** A pending delivery its queue message did not send within this long is sent by the cron. */
const STRANDED_AFTER_MS = 10 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

function requireRepo(deps: NotificationDeps): NotificationsRepo {
  if (!deps.notificationsRepo) throw new ResourceUnavailableError('Notifications are not configured.')
  return deps.notificationsRepo
}

// ─── Admin › Notifications ─────────────────────────────────────────────────

/** The channels Community's notification channel limit counts (ADR 0010), by label. */
export async function countedNotificationChannels(
  deps: Pick<NotificationDeps, 'notificationsRepo'>,
): Promise<string[]> {
  return deps.notificationsRepo ? (await deps.notificationsRepo.listChannels()).map((item) => item.label) : []
}

export async function listNotificationChannels(
  deps: NotificationDeps,
  now = Date.now(),
): Promise<NotificationChannel[]> {
  const repo = requireRepo(deps)
  const [channels, sent] = await Promise.all([repo.listChannels(), repo.countSentSince(startOfDay(now))])
  return channels.map((channel) => toChannel(channel, sent[channel.id] ?? 0))
}

export async function createNotificationChannel(
  deps: NotificationDeps,
  input: NotificationChannelInput,
  now = Date.now(),
): Promise<NotificationChannel> {
  const repo = requireRepo(deps)
  const record: NotificationChannelRecord = {
    id: generateUuidV7(now),
    userId: null,
    kind: input.kind,
    label: input.label.trim(),
    ...(await sealConfig(deps, input.kind, input.config)),
    language: input.language,
    events: null,
    createdAt: now,
    updatedAt: now,
    lastSentAt: null,
    lastError: null,
  }
  await repo.saveChannel(record)
  await saveRoutes(
    deps,
    DEFAULT_CHANNEL_EVENTS.map((event) => ({ event, target: record.id, enabled: true })),
    now,
  )
  return toChannel(record, 0)
}

export async function updateNotificationChannel(
  deps: NotificationDeps,
  id: string,
  patch: Partial<Omit<NotificationChannelInput, 'kind'>>,
  now = Date.now(),
): Promise<NotificationChannel> {
  const repo = requireRepo(deps)
  const current = await adminChannel(repo, id)
  const config = patch.config
    ? await sealConfig(
        deps,
        current.kind,
        mergeChannelConfig(current.kind, await openConfig(deps, current), patch.config),
      )
    : {}
  const next: NotificationChannelRecord = {
    ...current,
    label: patch.label?.trim() || current.label,
    language: patch.language ?? current.language,
    ...config,
    updatedAt: now,
  }
  await repo.saveChannel(next)
  const sent = await repo.countSentSince(startOfDay(now))
  return toChannel(next, sent[id] ?? 0)
}

export async function deleteNotificationChannel(deps: NotificationDeps, id: string, now = Date.now()): Promise<void> {
  const repo = requireRepo(deps)
  await adminChannel(repo, id)
  await repo.deleteChannel(id)
  const routes = await deps.siteSettings.get('notification_routes')
  if (routes?.some((route) => route.target === id)) {
    await deps.siteSettings.set(
      'notification_routes',
      routes.filter((route) => route.target !== id),
      now,
    )
  }
}

/** Sets cells of the matrix, keeping the others as they are. */
async function saveRoutes(deps: NotificationDeps, cells: NotificationRoute[], now: number): Promise<void> {
  const changed = new Set(cells.map((cell) => `${cell.event}|${cell.target}`))
  const kept = ((await deps.siteSettings.get('notification_routes')) ?? []).filter(
    (route) => !changed.has(`${route.event}|${route.target}`),
  )
  await deps.siteSettings.set('notification_routes', [...kept, ...cells], now)
}

export async function testNotificationChannel(deps: NotificationDeps, id: string): Promise<NotificationTestResult> {
  const repo = requireRepo(deps)
  return sendTest(deps, await adminChannel(repo, id))
}

/** A webhook channel's signing secret, for setting up the receiver that checks it. */
export async function revealNotificationWebhookSecret(
  deps: NotificationDeps,
  id: string,
): Promise<NotificationWebhookSecret> {
  return webhookSecret(deps, await adminChannel(requireRepo(deps), id))
}

/** The event × channel matrix, with the defaults filled in for cells nobody set. */
export async function getNotificationRoutes(deps: NotificationDeps): Promise<NotificationRoutes> {
  const repo = requireRepo(deps)
  const [channels, cells] = await Promise.all([repo.listChannels(), deps.siteSettings.get('notification_routes')])
  const set = new Map((cells ?? []).map((cell) => [`${cell.event}|${cell.target}`, cell.enabled]))
  return {
    routes: NOTIFICATION_EVENTS.map((event) => {
      const targets = channels.filter((channel) => set.get(`${event}|${channel.id}`)).map((channel) => channel.id)
      if (requesterEnabled(event, set)) targets.push(NOTIFICATION_REQUESTER_TARGET)
      return { event, targets }
    }),
  }
}

/** Turns one cell of the matrix on or off. */
export async function setNotificationRoute(
  deps: NotificationDeps,
  event: NotificationEvent,
  target: string,
  enabled: boolean,
  now = Date.now(),
): Promise<NotificationRoutes> {
  const repo = requireRepo(deps)
  if (target === NOTIFICATION_REQUESTER_TARGET) {
    if (!isMemberEvent(event)) {
      throw new ResourceConflictError('This event concerns administrators and cannot go to the requester.')
    }
  } else {
    await adminChannel(repo, target)
  }
  await saveRoutes(deps, [{ event, target, enabled }], now)
  return getNotificationRoutes(deps)
}

function requesterEnabled(event: NotificationEvent, set: Map<string, boolean>): boolean {
  if (!isMemberEvent(event)) return false
  return set.get(`${event}|${NOTIFICATION_REQUESTER_TARGET}`) ?? DEFAULT_REQUESTER_EVENTS.includes(event)
}

async function adminChannel(repo: NotificationsRepo, id: string): Promise<NotificationChannelRecord> {
  const channel = await repo.getChannel(id)
  if (!channel || channel.userId !== null) throw new ResourceNotFoundError('Notification channel not found.')
  return channel
}

// ─── Settings › Notifications ──────────────────────────────────────────────

export async function getMemberNotifications(
  deps: NotificationDeps,
  userId: string,
  now = Date.now(),
): Promise<MemberNotificationSettings> {
  const repo = requireRepo(deps)
  const channel = await repo.getMemberChannel(userId)
  if (!channel) return { channel: null, events: [...ALL_MEMBER_EVENTS] }
  const sent = await repo.countSentSince(startOfDay(now))
  return { channel: toChannel(channel, sent[channel.id] ?? 0), events: channel.events ?? [] }
}

const ALL_MEMBER_EVENTS: readonly MemberNotificationEvent[] = MEMBER_NOTIFICATION_EVENTS

/** Binds (or rebinds) the member's own channel and the events they want on it. */
export async function setMemberNotifications(
  deps: NotificationDeps,
  userId: string,
  input: MemberNotificationInput,
  now = Date.now(),
): Promise<MemberNotificationSettings> {
  const repo = requireRepo(deps)
  const current = await repo.getMemberChannel(userId)
  const sameKind = current?.kind === input.kind
  const record: NotificationChannelRecord = {
    id: current?.id ?? generateUuidV7(now),
    userId,
    kind: input.kind,
    label: input.kind,
    ...(await sealConfig(
      deps,
      input.kind,
      sameKind ? mergeChannelConfig(input.kind, await openConfig(deps, current), input.config) : input.config,
    )),
    language: input.language,
    events: ALL_MEMBER_EVENTS.filter((event) => input.events.includes(event)),
    createdAt: current?.createdAt ?? now,
    updatedAt: now,
    lastSentAt: sameKind ? current.lastSentAt : null,
    lastError: sameKind ? current.lastError : null,
  }
  await repo.saveChannel(record)
  return getMemberNotifications(deps, userId, now)
}

export async function deleteMemberNotifications(deps: NotificationDeps, userId: string): Promise<void> {
  const repo = requireRepo(deps)
  const channel = await repo.getMemberChannel(userId)
  if (channel) await repo.deleteChannel(channel.id)
}

export async function testMemberNotifications(deps: NotificationDeps, userId: string): Promise<NotificationTestResult> {
  const repo = requireRepo(deps)
  const channel = await repo.getMemberChannel(userId)
  if (!channel) throw new ResourceNotFoundError('You have not bound a notification channel.')
  return sendTest(deps, channel)
}

/** The signing secret of the member's own webhook channel. */
export async function revealMemberWebhookSecret(
  deps: NotificationDeps,
  userId: string,
): Promise<NotificationWebhookSecret> {
  const channel = await requireRepo(deps).getMemberChannel(userId)
  if (!channel) throw new ResourceNotFoundError('You have not bound a notification channel.')
  return webhookSecret(deps, channel)
}

async function webhookSecret(
  deps: NotificationDeps,
  channel: NotificationChannelRecord,
): Promise<NotificationWebhookSecret> {
  const secret = channel.kind === 'webhook' ? (await openConfig(deps, channel)).secret : undefined
  if (!secret) throw new ResourceNotFoundError('This channel has no webhook secret.')
  return { secret }
}

async function sendTest(deps: NotificationDeps, channel: NotificationChannelRecord): Promise<NotificationTestResult> {
  const now = Date.now()
  const result = await send(deps, channel, {
    id: generateUuidV7(now),
    event: 'test',
    payload: {},
    sentAt: now,
  })
  await deps.notificationsRepo?.recordChannelResult(channel.id, result, now)
  return result
}

// ─── Sending ───────────────────────────────────────────────────────────────

/** Something worth telling: the event, what it is about, and the member it concerns. */
export interface NotificationInput {
  event: NotificationEvent
  payload: NotificationPayload
  /** The member who made the request, for the "requester" column. */
  requesterId?: string | null
  /** new-episode: deliveries with the same key within the hour go out as one message. */
  groupKey?: string
  /**
   * What happened, once: a second notification with the same key is not delivered again on any
   * channel, so whoever tells of an event may tell of it twice (an event delivered again).
   */
  onceKey?: string
}

/**
 * Tells every channel the matrix routes this event to: the administrators' channels, and the
 * requester's own channel when the event concerns them and they want it. Never throws: a
 * notification that cannot be queued is logged, and what caused it carries on.
 */
export async function notify(deps: NotificationDeps, input: NotificationInput, now = Date.now()): Promise<void> {
  const repo = deps.notificationsRepo
  if (!repo) return
  try {
    for (const channel of await recipients(deps, repo, input)) {
      await enqueueDelivery(deps, repo, channel, input, now)
    }
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'notification.enqueue.failed',
        notification: input.event,
        errorClass: error instanceof Error ? error.name : 'UnknownError',
        message: error instanceof Error ? error.message : String(error),
      }),
    )
  }
}

async function recipients(
  deps: NotificationDeps,
  repo: NotificationsRepo,
  input: NotificationInput,
): Promise<NotificationChannelRecord[]> {
  const { routes } = await getNotificationRoutes(deps)
  const targets = routes.find((route) => route.event === input.event)?.targets ?? []
  const channels = (await repo.listChannels()).filter((channel) => targets.includes(channel.id))
  if (targets.includes(NOTIFICATION_REQUESTER_TARGET) && isMemberEvent(input.event)) {
    const own = input.requesterId ? await repo.getMemberChannel(input.requesterId) : null
    if (own?.events?.includes(input.event)) channels.push(own)
  }
  return channels
}

async function enqueueDelivery(
  deps: NotificationDeps,
  repo: NotificationsRepo,
  channel: NotificationChannelRecord,
  input: NotificationInput,
  now: number,
): Promise<void> {
  if (input.groupKey) {
    const waiting = await repo.findWaitingGroup(channel.id, input.groupKey)
    if (waiting) {
      await repo.updateDeliveryPayload(waiting.id, mergeEpisodes(waiting.payload, input.payload))
      return
    }
  }
  const delay = input.groupKey ? NEW_EPISODE_WINDOW_MS : 0
  const delivery: NotificationDeliveryRecord = {
    id: input.onceKey ? await onceDeliveryId(channel.id, input.onceKey) : generateUuidV7(now),
    channelId: channel.id,
    event: input.event,
    groupKey: input.groupKey ?? null,
    payload: input.payload,
    status: 'pending',
    attempts: 0,
    deliverAfter: now + delay,
    createdAt: now,
    sentAt: null,
    error: null,
  }
  if (!(await repo.createDelivery(delivery))) return
  if (deps.notificationQueue) await deps.notificationQueue.enqueue(delivery.id, delay / 1000)
  else if (!delay) await deliverNotification(deps, delivery.id, now)
}

/** The id a channel's delivery of a once-keyed notification has, the same each time it is told. */
async function onceDeliveryId(channelId: string, key: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${channelId}\n${key}`))
  const hex = [...new Uint8Array(digest).slice(0, 16)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  // Shaped as a UUID (version 8, a name-based one), as every delivery id is.
  const variant = ((Number.parseInt(hex[16] ?? '0', 16) & 0x3) | 0x8).toString(16)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/**
 * Sends one delivery. A failure is tried again five minutes later, up to three attempts; the
 * channel shows the last failure until a delivery succeeds.
 */
export async function deliverNotification(deps: NotificationDeps, deliveryId: string, now = Date.now()): Promise<void> {
  const repo = deps.notificationsRepo
  if (!repo) return
  const delivery = await repo.getDelivery(deliveryId)
  if (delivery?.status !== 'pending' || delivery.deliverAfter > now) return
  const channel = await repo.getChannel(delivery.channelId)
  if (!channel || !(await repo.claimDelivery(delivery.id))) return
  const result = await send(deps, channel, {
    id: delivery.id,
    event: delivery.event,
    payload: delivery.payload,
    sentAt: now,
  })
  const attempts = delivery.attempts + 1
  await repo.recordChannelResult(channel.id, result, now)
  if (result.ok) {
    await repo.finishDelivery(delivery.id, { status: 'sent', attempts, error: null, sentAt: now, deliverAfter: now })
    return
  }
  const retry = attempts < MAX_ATTEMPTS
  await repo.finishDelivery(delivery.id, {
    status: retry ? 'pending' : 'failed',
    attempts,
    error: result.error,
    sentAt: null,
    deliverAfter: now + RETRY_DELAY_MS,
  })
  if (retry) await deps.notificationQueue?.enqueue(delivery.id, RETRY_DELAY_MS / 1000)
}

/** Sends what its queue message did not: retries without a queue, and stranded deliveries. */
export async function deliverDueNotifications(deps: NotificationDeps, now = Date.now()): Promise<void> {
  const repo = deps.notificationsRepo
  if (!repo) return
  const before = deps.notificationQueue ? now - STRANDED_AFTER_MS : now
  for (const delivery of await repo.listDueDeliveries(before, 50)) {
    await deliverNotification(deps, delivery.id, now)
  }
}

async function send(
  deps: NotificationDeps,
  channel: NotificationChannelRecord,
  envelope: { id: string; event: NotificationEvent | 'test'; payload: NotificationPayload; sentAt: number },
): Promise<NotificationTestResult> {
  if (!deps.notifier) return { ok: false, error: 'Notifications are not configured.' }
  try {
    const message = renderNotification(envelope.event, envelope.payload, channel.language)
    await deps.notifier.send({ kind: channel.kind, config: await openConfig(deps, channel) }, message, envelope)
    return { ok: true, error: null }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

// ─── Shapes ────────────────────────────────────────────────────────────────

function toChannel(record: NotificationChannelRecord, sentToday: number): NotificationChannel {
  return {
    id: record.id,
    kind: record.kind,
    label: record.label,
    config: { ...record.config, ...record.secretHints },
    language: record.language,
    sentToday,
    lastSentAt: record.lastSentAt === null ? null : new Date(record.lastSentAt).toISOString(),
    lastError: record.lastError,
    createdAt: new Date(record.createdAt).toISOString(),
  }
}

type SealedConfig = Pick<NotificationChannelRecord, 'config' | 'secretsEncrypted' | 'secretHints'>

function requireSealer(deps: NotificationDeps): SecretSealer {
  if (!deps.secretSealer) throw new ResourceUnavailableError('Credentials encryption is not configured.')
  return deps.secretSealer
}

/**
 * Checks a channel's settings and splits them for storage: the credentials sealed, with masked
 * hints to show, and the rest in the clear.
 */
async function sealConfig(
  deps: NotificationDeps,
  kind: NotificationChannelKind,
  config: NotificationChannelConfig,
): Promise<SealedConfig> {
  const { plain, secrets } = splitChannelConfig(kind, withWebhookSecret(kind, normalizeChannelConfig(kind, config)))
  const sealed = Object.keys(secrets).length > 0 ? await requireSealer(deps).seal(secrets) : null
  return { config: plain, secretsEncrypted: sealed, secretHints: maskSecrets(secrets) }
}

/** A channel's full settings, its credentials opened: only to send through it or to change it. */
async function openConfig(
  deps: NotificationDeps,
  channel: NotificationChannelRecord,
): Promise<NotificationChannelConfig> {
  if (!channel.secretsEncrypted) return { ...channel.config }
  const secrets = (await requireSealer(deps).open(channel.secretsEncrypted)) as NotificationChannelConfig
  return { ...channel.config, ...secrets }
}

/** A webhook keeps the secret it was given or generated; Airkino signs every delivery with it. */
function withWebhookSecret(
  kind: NotificationChannelKind,
  config: NotificationChannelConfig,
): NotificationChannelConfig {
  if (kind !== 'webhook' || config.secret) return config
  const bytes = crypto.getRandomValues(new Uint8Array(24))
  return { ...config, secret: `whsec_${[...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')}` }
}

function startOfDay(now: number): number {
  return now - (now % DAY_MS)
}
