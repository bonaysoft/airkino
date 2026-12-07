import {
  MEMBER_NOTIFICATION_EVENTS,
  type MemberNotificationEvent,
  NOTIFICATION_SECRET_FIELDS,
  NOTIFICATION_SECRET_MASK,
  type NotificationChannelConfig,
  type NotificationChannelKind,
  type NotificationEvent,
  type NotificationLanguage,
} from '@shared/types/notifications'

/** New episodes of one season are gathered for this long and sent as one message. */
export const NEW_EPISODE_WINDOW_MS = 60 * 60 * 1000

/** A health check must fail this many times in a row before anyone is told. */
export const HEALTH_FAILURE_THRESHOLD = 3

/** A storage counts as nearly full from this share of its quota on. */
export const STORAGE_NEARLY_FULL_RATIO = 0.9

/** The events an administrator's channel gets when it is added. */
export const DEFAULT_CHANNEL_EVENTS: readonly NotificationEvent[] = [
  'request-pending',
  'fulfilment-failed',
  'download-failed',
  'health',
  'storage-scan-finished',
]

/** The events the requester's own channel gets until an administrator changes the matrix. */
export const DEFAULT_REQUESTER_EVENTS: readonly MemberNotificationEvent[] = [
  'request-approved',
  'request-completed',
  'request-rejected',
  'new-episode',
  'new-book',
  'new-works',
  'connector-expired',
]

export function isMemberEvent(event: NotificationEvent): event is MemberNotificationEvent {
  return (MEMBER_NOTIFICATION_EVENTS as readonly string[]).includes(event)
}

/** What a notification is about; each event uses the fields it needs. */
export interface NotificationPayload {
  title?: string
  year?: string | null
  seasonNumber?: number | null
  /** new-episode: the episode numbers that arrived, in order. */
  episodes?: number[]
  requester?: string
  reason?: string | null
  /** health: what failed. */
  subject?: { kind: 'node' | 'storage' | 'indexer'; name: string; percent?: number }
  /** new-works: how many; storage-scan-finished: the storage path scanned. */
  count?: number
  path?: string
  /** storage-scan-finished: what the scan did with the files it read. */
  scan?: { added: number; updated: number; unidentified: number; failed: number }
  /** list-sync-finished: what a sync added to the member's lists and requested. */
  sync?: { added: number; requested: number }
  /** background-task-failed: the task, and the steps of it that failed. */
  task?: string
  steps?: string[]
  /** new-book: the followed author. */
  author?: string | null
  /** new-works: what is followed, and the new works' names, in order. */
  followed?: 'artist' | 'author' | 'series'
  works?: string[]
  /** Where in Airkino the notification is about, as a full URL. */
  link?: string | null
  /** The Airkino page an inbox message opens, as a path, when it is more precise than the event's. */
  page?: string | null
}

export class NotificationConfigError extends Error {}

const REQUIRED: Record<NotificationChannelKind, (keyof NotificationChannelConfig)[]> = {
  telegram: ['botToken', 'chatId'],
  bark: ['deviceKey'],
  wecom: ['url'],
  email: ['email'],
  ntfy: ['topic'],
  discord: ['url'],
  webhook: ['url'],
}

const ALLOWED: Record<NotificationChannelKind, (keyof NotificationChannelConfig)[]> = {
  telegram: ['botToken', 'chatId'],
  bark: ['serverUrl', 'deviceKey'],
  wecom: ['url'],
  email: ['email'],
  ntfy: ['serverUrl', 'topic', 'token'],
  discord: ['url'],
  webhook: ['url', 'secret'],
}

const URL_FIELDS = new Set<keyof NotificationChannelConfig>(['url', 'serverUrl'])
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * Keeps only the fields a kind uses, trimmed, and checks the required ones are there and that
 * addresses are http(s) URLs or an email address.
 */
export function normalizeChannelConfig(
  kind: NotificationChannelKind,
  config: NotificationChannelConfig,
): NotificationChannelConfig {
  const result: NotificationChannelConfig = {}
  for (const field of ALLOWED[kind]) {
    const value = config[field]?.trim()
    if (value) result[field] = value
  }
  for (const field of REQUIRED[kind]) {
    if (!result[field]) throw new NotificationConfigError(`${field} is required for a ${kind} channel.`)
  }
  for (const field of URL_FIELDS) {
    const value = result[field]
    if (value && !isHttpUrl(value)) throw new NotificationConfigError(`${field} must be an http(s) URL.`)
  }
  if (result.email && !EMAIL.test(result.email)) throw new NotificationConfigError('email is not an email address.')
  return result
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:'
  } catch {
    return false
  }
}

/** A channel's settings split into what is stored in the clear and its credentials. */
export interface SplitChannelConfig {
  plain: NotificationChannelConfig
  secrets: NotificationChannelConfig
}

export function splitChannelConfig(
  kind: NotificationChannelKind,
  config: NotificationChannelConfig,
): SplitChannelConfig {
  const secretFields: readonly string[] = NOTIFICATION_SECRET_FIELDS[kind]
  const plain: NotificationChannelConfig = {}
  const secrets: NotificationChannelConfig = {}
  for (const [field, value] of Object.entries(config) as [keyof NotificationChannelConfig, string | undefined][]) {
    if (value === undefined) continue
    if (secretFields.includes(field)) secrets[field] = value
    else plain[field] = value
  }
  return { plain, secrets }
}

/** `••••` and the last four characters: enough to recognise a credential, not to use it. */
export function maskSecret(value: string): string {
  return `${NOTIFICATION_SECRET_MASK}${value.length > 8 ? value.slice(-4) : ''}`
}

export function maskSecrets(secrets: NotificationChannelConfig): NotificationChannelConfig {
  return Object.fromEntries(
    Object.entries(secrets).map(([field, value]) => [field, maskSecret(value as string)]),
  ) as NotificationChannelConfig
}

/**
 * The settings an update leaves: plain fields it sends replace the stored ones (an empty one
 * clears it); a credential it leaves empty, or sends back masked, keeps the stored one.
 */
export function mergeChannelConfig(
  kind: NotificationChannelKind,
  stored: NotificationChannelConfig,
  update: NotificationChannelConfig,
): NotificationChannelConfig {
  const secretFields: readonly string[] = NOTIFICATION_SECRET_FIELDS[kind]
  const result: NotificationChannelConfig = { ...stored }
  for (const [field, value] of Object.entries(update) as [keyof NotificationChannelConfig, string | undefined][]) {
    if (value === undefined) continue
    const kept = !value.trim() || value.startsWith(NOTIFICATION_SECRET_MASK)
    if (secretFields.includes(field) && kept) continue
    result[field] = value
  }
  return result
}

/** Adds the episodes of a later new-episode notification to one still waiting to be sent. */
export function mergeEpisodes(waiting: NotificationPayload, next: NotificationPayload): NotificationPayload {
  const episodes = [...new Set([...(waiting.episodes ?? []), ...(next.episodes ?? [])])].sort((a, b) => a - b)
  return { ...waiting, episodes }
}

export interface NotificationMessage {
  title: string
  text: string
}

type Event = NotificationEvent | 'test'

/** The message a channel sends for an event, in the channel's language. */
export function renderNotification(
  event: Event,
  payload: NotificationPayload,
  language: NotificationLanguage,
): NotificationMessage {
  const message = language === 'zh' ? renderZh(event, payload) : renderEn(event, payload)
  return payload.link ? { ...message, text: `${message.text}\n${payload.link}` } : message
}

function renderZh(event: Event, payload: NotificationPayload): NotificationMessage {
  const name = zhTitle(payload)
  switch (event) {
    case 'test':
      return { title: 'Airkino 测试通知', text: '这条渠道可以正常收到 Airkino 的通知。' }
    case 'request-pending':
      return { title: '有新请求', text: `${payload.requester ?? '有人'}请求了${name}，等你审批。` }
    case 'request-approved':
      return { title: '请求已批准', text: `${name}的请求已批准，正在获取。` }
    case 'request-completed':
      return { title: '请求入库了', text: `${name}已经入库，可以看了。` }
    case 'request-rejected':
      return {
        title: '请求被拒绝',
        text: `${name}的请求被拒绝了${payload.reason ? `：${payload.reason}` : '。'}`,
      }
    case 'new-episode':
      return { title: '追的剧有新集', text: `${name}${zhEpisodes(payload.episodes)}已经入库。` }
    case 'new-book':
      return {
        title: '关注的作者有新书',
        text: `${payload.author ?? '你关注的作者'}出了新书${name}，已开始获取。`,
      }
    case 'new-works':
      if (payload.followed === 'series') return { title: '追的剧有新一季', text: `${name}开播了。` }
      return {
        title: payload.followed === 'author' ? '关注的作者有新书' : '关注的艺人有新作',
        text: `${payload.title ?? '你关注的人'}有 ${payload.works?.length ?? payload.count ?? 1} 部新作${zhWorks(payload.works)}。`,
      }
    case 'fulfilment-failed':
      return { title: '自动获取失败', text: `${name}没有自动找到能用的资源，需要你手动挑一个。` }
    case 'download-failed':
      return { title: '下载失败', text: `${name}下载失败${payload.reason ? `：${payload.reason}` : '。'}` }
    case 'health':
      return { title: zhHealthTitle(payload.subject), text: zhHealthText(payload.subject) }
    case 'storage-scan-finished': {
      const scan = payload.scan ?? { added: 0, updated: 0, unidentified: 0, failed: 0 }
      const unidentified = scan.unidentified > 0 ? `，${scan.unidentified} 个没认出来，去扫描结果里手动匹配` : ''
      return {
        title: '存储扫描完成',
        text: `扫描${payload.path ? ` ${payload.path} ` : ''}新增 ${scan.added} 个、更新 ${scan.updated} 个、失败 ${scan.failed} 个${unidentified}。`,
      }
    }
    case 'list-sync-finished':
      if (payload.reason)
        return { title: '同步失败', text: `「${payload.title ?? '列表'}」同步失败：${payload.reason}` }
      return {
        title: '同步完成',
        text: `「${payload.title ?? '列表'}」同步完成，新增 ${payload.sync?.added ?? 0} 部，请求 ${payload.sync?.requested ?? 0} 部。`,
      }
    case 'connector-expired':
      return {
        title: '账号需要重新连接',
        text: `${payload.title ?? '连接的账号'}的授权已失效，重新连接后才能继续同步。`,
      }
    case 'metadata-refresh-finished':
      return { title: '元数据刷新完成', text: '资料库里的作品都已重新读取了一遍元数据。' }
    case 'background-task-failed':
      return {
        title: '后台任务失败',
        text: `手动运行的后台任务失败了${payload.steps?.length ? `，${payload.steps.length} 个步骤出错` : ''}，详情见后台任务页。`,
      }
  }
}

function zhTitle(payload: NotificationPayload): string {
  const base = `《${payload.title ?? '未知'}》`
  return payload.seasonNumber != null ? `${base}第 ${payload.seasonNumber} 季` : base
}

function zhWorks(works: string[] | undefined): string {
  return works?.length ? `：${works.map((work) => `《${work}》`).join('、')}` : ''
}

function zhEpisodes(episodes: number[] | undefined): string {
  if (!episodes?.length) return '的新集'
  return ` 第 ${episodes.join('、')} 集`
}

function zhHealthTitle(subject: NotificationPayload['subject']): string {
  if (subject?.kind === 'storage') return '存储快满了'
  if (subject?.kind === 'indexer') return '索引器连不上'
  return '节点离线'
}

function zhHealthText(subject: NotificationPayload['subject']): string {
  const name = subject?.name ?? ''
  if (subject?.kind === 'storage') return `存储「${name}」已用 ${subject.percent ?? 90}%，快满了。`
  if (subject?.kind === 'indexer') return `索引器「${name}」连续 ${HEALTH_FAILURE_THRESHOLD} 次连不上。`
  return `节点「${name}」连续 ${HEALTH_FAILURE_THRESHOLD} 次检查都不在线，新任务会交给其他节点。`
}

function renderEn(event: Event, payload: NotificationPayload): NotificationMessage {
  const name = enTitle(payload)
  switch (event) {
    case 'test':
      return { title: 'Airkino test notification', text: 'This channel receives notifications from Airkino.' }
    case 'request-pending':
      return {
        title: 'New request',
        text: `${payload.requester ?? 'Someone'} requested ${name}. It needs your approval.`,
      }
    case 'request-approved':
      return { title: 'Request approved', text: `Your request for ${name} was approved; Airkino is getting it now.` }
    case 'request-completed':
      return { title: 'Request ready', text: `${name} is in the library and ready to watch.` }
    case 'request-rejected':
      return {
        title: 'Request declined',
        text: `Your request for ${name} was declined${payload.reason ? `: ${payload.reason}` : '.'}`,
      }
    case 'new-episode':
      return { title: 'New episodes', text: `${name}${enEpisodes(payload.episodes)} arrived in the library.` }
    case 'new-book':
      return {
        title: 'New book',
        text: `${payload.author ?? 'An author you follow'} has a new book, ${name}. It is being got.`,
      }
    case 'new-works': {
      if (payload.followed === 'series') return { title: 'New season', text: `${name} has started airing.` }
      const count = payload.works?.length ?? payload.count ?? 1
      return {
        title: payload.followed === 'author' ? 'New books' : 'New releases',
        text: `${payload.title ?? 'Someone you follow'} has ${count} new ${count === 1 ? 'work' : 'works'}${payload.works?.length ? `: ${payload.works.join(', ')}` : ''}.`,
      }
    }
    case 'fulfilment-failed':
      return { title: 'Automatic fetch failed', text: `No usable release was found for ${name}. Pick one by hand.` }
    case 'download-failed':
      return {
        title: 'Download failed',
        text: `${name} failed to download${payload.reason ? `: ${payload.reason}` : '.'}`,
      }
    case 'health':
      return enHealth(payload.subject)
    case 'storage-scan-finished': {
      const scan = payload.scan ?? { added: 0, updated: 0, unidentified: 0, failed: 0 }
      const unidentified =
        scan.unidentified > 0 ? ` ${scan.unidentified} could not be identified; match them in the scan's results.` : ''
      return {
        title: 'Storage scan finished',
        text: `The scan${payload.path ? ` of ${payload.path}` : ''} added ${scan.added}, updated ${scan.updated} and failed ${scan.failed} file(s).${unidentified}`,
      }
    }
    case 'list-sync-finished':
      if (payload.reason)
        return { title: 'Sync failed', text: `${payload.title ?? 'Your list'} failed to sync: ${payload.reason}` }
      return {
        title: 'Sync finished',
        text: `${payload.title ?? 'Your list'} synced: ${payload.sync?.added ?? 0} added, ${payload.sync?.requested ?? 0} requested.`,
      }
    case 'connector-expired':
      return {
        title: 'Reconnect your account',
        text: `${payload.title ?? 'A connected account'} no longer lets Airkino in. Connect it again to keep syncing.`,
      }
    case 'metadata-refresh-finished':
      return { title: 'Metadata refresh finished', text: 'Every work in the library has had its metadata read again.' }
    case 'background-task-failed':
      return {
        title: 'Background task failed',
        text: `A background task run by hand failed${payload.steps?.length ? `: ${payload.steps.length === 1 ? '1 step' : `${payload.steps.length} steps`} went wrong` : ''}. See Background tasks.`,
      }
  }
}

function enTitle(payload: NotificationPayload): string {
  const base = payload.title ?? 'Unknown title'
  return payload.seasonNumber != null ? `${base} season ${payload.seasonNumber}` : base
}

function enEpisodes(episodes: number[] | undefined): string {
  if (!episodes?.length) return ': new episodes'
  return episodes.length === 1 ? ` episode ${episodes[0]}` : ` episodes ${episodes.join(', ')}`
}

function enHealth(subject: NotificationPayload['subject']): NotificationMessage {
  const name = subject?.name ?? ''
  if (subject?.kind === 'storage') {
    return { title: 'Storage nearly full', text: `Storage "${name}" is ${subject.percent ?? 90}% full.` }
  }
  if (subject?.kind === 'indexer') {
    return {
      title: 'Indexer unreachable',
      text: `Indexer "${name}" failed ${HEALTH_FAILURE_THRESHOLD} checks in a row.`,
    }
  }
  return {
    title: 'Node offline',
    text: `Node "${name}" was offline for ${HEALTH_FAILURE_THRESHOLD} checks in a row. New tasks go to other nodes.`,
  }
}

// ─── Inbox ─────────────────────────────────────────────────────────────────

/** An inbox keeps messages this long, and at most INBOX_KEEP of them per member. */
export const INBOX_RETENTION_MS = 90 * 24 * 60 * 60 * 1000
export const INBOX_KEEP = 500

/** Events that concern members but that administrators are also told of in their inboxes. */
const ADMIN_INBOX_MEMBER_EVENTS: readonly NotificationEvent[] = ['download-failed']

/** Whether administrators' inboxes get the event. */
export function tellsAdministrators(event: NotificationEvent): boolean {
  return !isMemberEvent(event) || ADMIN_INBOX_MEMBER_EVENTS.includes(event)
}

/** The Airkino page an inbox message opens, for a member or for an administrator. */
export function inboxLink(event: NotificationEvent, payload: NotificationPayload, admin: boolean): string | null {
  if (payload.page) return payload.page
  switch (event) {
    case 'request-pending':
    case 'fulfilment-failed':
      return '/admin/requests'
    case 'request-approved':
    case 'request-completed':
    case 'request-rejected':
    case 'new-episode':
      return '/requests'
    case 'list-sync-finished':
    case 'connector-expired':
      return '/settings#imports'
    case 'download-failed':
      return admin ? '/admin/downloaders' : '/requests'
    case 'new-book':
      return '/books/saved'
    case 'new-works':
      if (payload.followed === 'series') return '/films/saved'
      return payload.followed === 'author' ? '/books/saved' : '/music/saved'
    case 'health':
      if (payload.subject?.kind === 'storage') return '/admin/storages'
      if (payload.subject?.kind === 'indexer') return '/admin/indexers'
      return '/admin/downloaders'
    case 'storage-scan-finished':
      return '/admin/storages'
    case 'metadata-refresh-finished':
      return '/admin/media-sources'
    case 'background-task-failed':
      return '/admin/background-tasks'
  }
}
