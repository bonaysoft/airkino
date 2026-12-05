import { NEW_EPISODE_WINDOW_MS } from '@server/domain/notifications'
import type { MemberNotificationEvent, NotificationEvent } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import {
  checkInstanceHealth,
  createNotificationChannel,
  deleteMemberNotifications,
  deleteNotificationChannel,
  deliverDueNotifications,
  deliverNotification,
  getMemberNotifications,
  getNotificationRoutes,
  listNotificationChannels,
  NotificationConfigError,
  notify,
  notifyDownloadCompleted,
  notifyDownloadFailed,
  notifyRequest,
  notifyScanUnidentified,
  revealMemberWebhookSecret,
  revealNotificationWebhookSecret,
  setMemberNotifications,
  setNotificationRoute,
  testMemberNotifications,
  testNotificationChannel,
  updateNotificationChannel,
} from './notifications'
import type { NotificationChannelRecord, NotificationDeliveryRecord, NotificationsRepo, RequestRecord } from './ports'
import { settleRequestForDownload } from './requests'

/** Pro, as the last license sync left it: these tests exercise what Community limits (ADR 0010). */
const PRO_LICENCE = {
  instanceRegistrationsRepo: { get: async () => ({ license: { status: 'active', entitlements: ['pro'] } }) },
}

import { ResourceConflictError, ResourceNotFoundError, ResourceUnavailableError } from './resource-errors'

class MemoryNotifications implements NotificationsRepo {
  channels = new Map<string, NotificationChannelRecord>()
  routes = new Map<string, { event: NotificationEvent; target: string; enabled: boolean }>()
  deliveries = new Map<string, NotificationDeliveryRecord>()
  health = new Map<string, { failures: number; alerted: boolean }>()

  async listChannels() {
    return [...this.channels.values()].filter((channel) => channel.userId === null)
  }
  async getChannel(id: string) {
    return this.channels.get(id) ?? null
  }
  async getMemberChannel(userId: string) {
    return [...this.channels.values()].find((channel) => channel.userId === userId) ?? null
  }
  async saveChannel(record: NotificationChannelRecord) {
    this.channels.set(record.id, { ...record })
  }
  async deleteChannel(id: string) {
    this.channels.delete(id)
    for (const [key, route] of this.routes) if (route.target === id) this.routes.delete(key)
  }
  async recordChannelResult(id: string, result: { ok: boolean; error: string | null }, now: number) {
    const channel = this.channels.get(id)
    if (channel) Object.assign(channel, result.ok ? { lastSentAt: now, lastError: null } : { lastError: result.error })
  }
  async countSentSince(since: number) {
    const counts: Record<string, number> = {}
    for (const delivery of this.deliveries.values()) {
      if (delivery.status === 'sent' && (delivery.sentAt ?? 0) >= since) {
        counts[delivery.channelId] = (counts[delivery.channelId] ?? 0) + 1
      }
    }
    return counts
  }
  async listRoutes() {
    return [...this.routes.values()]
  }
  async setRoute(event: NotificationEvent, target: string, enabled: boolean) {
    this.routes.set(`${event}|${target}`, { event, target, enabled })
  }
  async createDelivery(record: NotificationDeliveryRecord) {
    this.deliveries.set(record.id, { ...record })
  }
  async findWaitingGroup(channelId: string, groupKey: string) {
    return (
      [...this.deliveries.values()].find(
        (delivery) =>
          delivery.channelId === channelId &&
          delivery.groupKey === groupKey &&
          delivery.status === 'pending' &&
          delivery.attempts === 0,
      ) ?? null
    )
  }
  async updateDeliveryPayload(id: string, payload: NotificationDeliveryRecord['payload']) {
    const delivery = this.deliveries.get(id)
    if (delivery) delivery.payload = payload
  }
  async getDelivery(id: string) {
    const delivery = this.deliveries.get(id)
    return delivery ? { ...delivery } : null
  }
  async claimDelivery(id: string) {
    const delivery = this.deliveries.get(id)
    if (delivery?.status !== 'pending') return false
    delivery.status = 'sending'
    return true
  }
  async finishDelivery(id: string, patch: Partial<NotificationDeliveryRecord>) {
    Object.assign(this.deliveries.get(id) ?? {}, patch)
  }
  async listDueDeliveries(before: number, limit: number) {
    return [...this.deliveries.values()]
      .filter((delivery) => delivery.status === 'pending' && delivery.deliverAfter <= before)
      .slice(0, limit)
  }
  async recordHealth(subject: string, ok: boolean) {
    if (ok) {
      this.health.delete(subject)
      return { failures: 0, alerted: false }
    }
    const state = this.health.get(subject) ?? { failures: 0, alerted: false }
    state.failures += 1
    this.health.set(subject, state)
    return { ...state }
  }
  async markHealthAlerted(subject: string) {
    const state = this.health.get(subject)
    if (state) state.alerted = true
  }
}

function request(overrides: Partial<RequestRecord> = {}): RequestRecord {
  return {
    id: 'req-1',
    requestedByUserId: 'alice',
    requesterName: 'Alice',
    mediaKey: 'tmdb:movie:1',
    seasonNumber: null,
    bookFormat: null,
    status: 'approved',
    rejectionReason: null,
    downloadId: 'dl-1',
    download: null,
    downloadOwnerId: null,
    display: { title: 'Dune', year: '2021', imageUrl: null },
    follow: false,
    followScope: null,
    followFormat: null,
    followKnown: null,
    fulfilment: null,
    fulfilmentMessage: null,
    fulfilmentDetail: null,
    lastSearchedAt: null,
    nextSearchAt: null,
    nextAirDate: null,
    release: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  }
}

interface Setup {
  queue?: boolean
  requests?: RequestRecord[]
  completes?: string[]
  send?: (kind: string) => Promise<void>
}

/** Stands in for AES-GCM: reversible, and visibly not the plain value. */
const sealer = {
  async seal(value: unknown) {
    return `sealed:${btoa(JSON.stringify(value))}`
  },
  async open(envelope: string) {
    return JSON.parse(atob(envelope.slice('sealed:'.length))) as unknown
  },
}

/** A stored channel's settings with its credentials opened, as the notifier gets them. */
async function opened(channel: NotificationChannelRecord) {
  return {
    ...channel.config,
    ...(channel.secretsEncrypted ? ((await sealer.open(channel.secretsEncrypted)) as object) : {}),
  }
}

function setup(options: Setup = {}) {
  const repo = new MemoryNotifications()
  const sent: Array<{ kind: string; channelId: string; title: string; text: string; event: string }> = []
  const enqueued: Array<{ id: string; delay: number | undefined }> = []
  const requests = new Map((options.requests ?? [request()]).map((item) => [item.id, item]))
  const deps = {
    notificationsRepo: repo,
    secretSealer: sealer,
    notifier: {
      async send(
        channel: { kind: string; config: unknown },
        message: { title: string; text: string },
        envelope: { event: string },
      ) {
        await options.send?.(channel.kind)
        let id = ''
        for (const item of repo.channels.values()) {
          if (item.kind === channel.kind && JSON.stringify(await opened(item)) === JSON.stringify(channel.config)) {
            id = item.id
          }
        }
        sent.push({ kind: channel.kind, channelId: id, ...message, event: envelope.event })
      },
    },
    notificationQueue: options.queue
      ? {
          async enqueue(id: string, delay?: number) {
            enqueued.push({ id, delay })
          },
        }
      : undefined,
    requestsRepo: {
      async get(id: string) {
        return requests.get(id) ?? null
      },
      async listByDownloads(ids: readonly string[]) {
        return [...requests.values()].filter((item) => item.downloadId && ids.includes(item.downloadId))
      },
      async completeForDownload() {
        return options.completes ?? []
      },
    },
    ...PRO_LICENCE,
  } as unknown as Deps
  return { deps, repo, sent, enqueued }
}

async function bindAlice(
  deps: Deps,
  events: MemberNotificationEvent[] = ['request-completed', 'request-rejected', 'new-episode'],
) {
  return setMemberNotifications(deps, 'alice', {
    kind: 'ntfy',
    config: { topic: 'alice' },
    language: 'zh',
    events: [...events],
  })
}

describe('Admin › Notifications', () => {
  it('stores credentials sealed, shows them masked, and keeps one an update leaves empty [spec: notifications/credentials-encrypted]', async () => {
    const { deps, repo, sent } = setup()
    const channel = await createNotificationChannel(deps, {
      kind: 'telegram',
      label: 'Ops',
      config: { botToken: '123456:ABCDEFghijkl', chatId: '-100' },
      language: 'en',
    })
    const stored = repo.channels.get(channel.id) as NotificationChannelRecord
    expect(stored.config).toEqual({ chatId: '-100' })
    expect(stored.secretsEncrypted).toMatch(/^sealed:/)
    expect(JSON.stringify(stored)).not.toContain('ABCDEFghijkl')
    expect(channel.config).toEqual({ botToken: '••••ijkl', chatId: '-100' })
    expect((await listNotificationChannels(deps))[0]?.config.botToken).toBe('••••ijkl')

    for (const botToken of ['', '••••ijkl']) {
      await updateNotificationChannel(deps, channel.id, { config: { botToken, chatId: '-200' } })
      expect(await opened(repo.channels.get(channel.id) as NotificationChannelRecord)).toEqual({
        botToken: '123456:ABCDEFghijkl',
        chatId: '-200',
      })
    }
    await testNotificationChannel(deps, channel.id)
    expect(sent.at(-1)).toMatchObject({ channelId: channel.id, event: 'test' })

    const replaced = await updateNotificationChannel(deps, channel.id, { config: { botToken: '999:newtoken-wxyz' } })
    expect(replaced.config.botToken).toBe('••••wxyz')

    const email = await createNotificationChannel(deps, {
      kind: 'email',
      label: 'Mail',
      config: { email: 'ops@example.com' },
      language: 'en',
    })
    expect(repo.channels.get(email.id)).toMatchObject({ secretsEncrypted: null, secretHints: {} })
  })

  it('cannot store or use credentials without the credentials secret', async () => {
    const { deps } = setup()
    const withSecret = await createNotificationChannel(deps, {
      kind: 'ntfy',
      label: 'n',
      config: { topic: 't', token: 'tk_1234567890' },
      language: 'en',
    })
    const bare = { ...deps, secretSealer: undefined } as Deps
    await expect(
      createNotificationChannel(bare, {
        kind: 'discord',
        label: 'd',
        config: { url: 'https://d.test/x' },
        language: 'en',
      }),
    ).rejects.toBeInstanceOf(ResourceUnavailableError)
    expect(await testNotificationChannel(bare, withSecret.id)).toMatchObject({ ok: false })
    const plain = await createNotificationChannel(bare, {
      kind: 'ntfy',
      label: 'p',
      config: { topic: 'p' },
      language: 'en',
    })
    expect(await testNotificationChannel(bare, plain.id)).toEqual({ ok: true, error: null })
  })

  it('adds a channel with the administrator events on and keeps the matrix', async () => {
    const { deps } = setup()
    const channel = await createNotificationChannel(deps, {
      kind: 'telegram',
      label: ' Airkino 管理群 ',
      config: { botToken: '1:abc', chatId: '-100' },
      language: 'zh',
    })
    expect(channel).toMatchObject({ label: 'Airkino 管理群', sentToday: 0, lastSentAt: null, lastError: null })
    const routes = await getNotificationRoutes(deps)
    const targets = Object.fromEntries(routes.routes.map((route) => [route.event, route.targets]))
    expect(targets).toEqual({
      'request-pending': [channel.id],
      'request-completed': ['requester'],
      'request-rejected': ['requester'],
      'new-episode': ['requester'],
      'new-chapter': ['requester'],
      'novel-finished': ['requester'],
      'new-book': ['requester'],
      'fulfilment-failed': [channel.id],
      'download-failed': [channel.id],
      health: [channel.id],
      'scan-unidentified': [channel.id],
    })

    const renamed = await updateNotificationChannel(deps, channel.id, { label: '管理群', config: { chatId: '-200' } })
    expect(renamed).toMatchObject({ label: '管理群', config: { botToken: '••••', chatId: '-200' } })
    expect((await updateNotificationChannel(deps, channel.id, { language: 'en' })).language).toBe('en')
    expect(await listNotificationChannels(deps)).toHaveLength(1)

    await expect(setNotificationRoute(deps, 'health', 'requester', true)).rejects.toBeInstanceOf(ResourceConflictError)
    await expect(setNotificationRoute(deps, 'health', 'missing', true)).rejects.toBeInstanceOf(ResourceNotFoundError)
    await deleteNotificationChannel(deps, channel.id)
    expect(await listNotificationChannels(deps)).toEqual([])
    await expect(deleteNotificationChannel(deps, channel.id)).rejects.toBeInstanceOf(ResourceNotFoundError)
  })

  it('generates a webhook signing secret, and refuses incomplete settings', async () => {
    const { deps } = setup()
    const hook = await createNotificationChannel(deps, {
      kind: 'webhook',
      label: 'Hook',
      config: { url: 'https://hooks.test/a' },
      language: 'en',
    })
    expect(hook.config.secret).toMatch(/^••••[0-9a-f]{4}$/)
    const { secret } = await revealNotificationWebhookSecret(deps, hook.id)
    expect(secret).toMatch(/^whsec_[0-9a-f]{48}$/)
    expect(hook.config.secret).toBe(`••••${secret.slice(-4)}`)
    const kept = await updateNotificationChannel(deps, hook.id, { config: { url: 'https://hooks.test/b' } })
    expect(kept.config.secret).toBe(hook.config.secret)
    expect((await revealNotificationWebhookSecret(deps, hook.id)).secret).toBe(secret)
    const bark = await createNotificationChannel(deps, {
      kind: 'bark',
      label: 'B',
      config: { deviceKey: 'bark-device-key' },
      language: 'en',
    })
    await expect(revealNotificationWebhookSecret(deps, bark.id)).rejects.toBeInstanceOf(ResourceNotFoundError)
    await expect(
      createNotificationChannel(deps, { kind: 'bark', label: 'B', config: {}, language: 'en' }),
    ).rejects.toBeInstanceOf(NotificationConfigError)
  })

  it('sends a test and shows whether the channel works [spec: notifications/channel-test]', async () => {
    let fail = false
    const { deps, sent } = setup({
      send: async () => {
        if (fail) throw new Error('Telegram answered HTTP 401: Unauthorized')
      },
    })
    const channel = await createNotificationChannel(deps, {
      kind: 'telegram',
      label: 'TG',
      config: { botToken: '1:abc', chatId: '-100' },
      language: 'zh',
    })
    expect(await testNotificationChannel(deps, channel.id)).toEqual({ ok: true, error: null })
    expect(sent[0]).toMatchObject({ kind: 'telegram', event: 'test', title: 'Airkino 测试通知' })
    expect((await listNotificationChannels(deps))[0]?.lastSentAt).not.toBeNull()

    fail = true
    expect(await testNotificationChannel(deps, channel.id)).toEqual({
      ok: false,
      error: 'Telegram answered HTTP 401: Unauthorized',
    })
    expect((await listNotificationChannels(deps))[0]?.lastError).toBe('Telegram answered HTTP 401: Unauthorized')
  })

  it('stops sending an event unchecked in the matrix [spec: notifications/matrix-unchecked]', async () => {
    const { deps, sent } = setup()
    const channel = await createNotificationChannel(deps, {
      kind: 'discord',
      label: 'D',
      config: { url: 'https://discord.test/x' },
      language: 'en',
    })
    await notifyRequest(deps, 'request-pending', request({ status: 'pending' }))
    expect(sent.map((item) => [item.channelId, item.event])).toEqual([[channel.id, 'request-pending']])

    const routes = await setNotificationRoute(deps, 'request-pending', channel.id, false)
    expect(routes.routes.find((route) => route.event === 'request-pending')?.targets).toEqual([])
    await notifyRequest(deps, 'request-pending', request({ id: 'req-2', status: 'pending' }))
    expect(sent).toHaveLength(1)
  })

  it('is unavailable without its repository, and quietly skips notifying', async () => {
    const deps = {} as Deps
    await expect(listNotificationChannels(deps)).rejects.toBeInstanceOf(ResourceUnavailableError)
    await notify(deps, { event: 'health', payload: {} })
    await deliverNotification(deps, 'x')
    await deliverDueNotifications(deps)
    await checkInstanceHealth(deps, 'secret')
    await notifyDownloadCompleted(deps, { id: 'd', idempotencyKey: 'k' }, [])
    await notifyDownloadFailed(deps, { id: 'd', idempotencyKey: 'k', error: null, spec: {} as never, resultName: null })
  })
})

describe('Settings › Notifications', () => {
  it('binds, rebinds and unbinds the member channel and its events [spec: notifications/member-settings]', async () => {
    const { deps, sent } = setup()
    expect(await getMemberNotifications(deps, 'alice')).toEqual({
      channel: null,
      events: [
        'request-completed',
        'request-rejected',
        'new-episode',
        'new-chapter',
        'novel-finished',
        'new-book',
        'download-failed',
      ],
    })
    await expect(testMemberNotifications(deps, 'alice')).rejects.toBeInstanceOf(ResourceNotFoundError)

    const bound = await bindAlice(deps, ['request-completed'])
    expect(bound.channel).toMatchObject({ kind: 'ntfy', config: { topic: 'alice' } })
    expect(bound.events).toEqual(['request-completed'])
    const sameKind = await setMemberNotifications(deps, 'alice', {
      kind: 'ntfy',
      config: {},
      language: 'zh',
      events: ['new-episode', 'request-completed'],
    })
    expect(sameKind.channel?.config).toEqual({ topic: 'alice' })
    expect(sameKind.events).toEqual(['request-completed', 'new-episode'])
    expect(await testMemberNotifications(deps, 'alice')).toEqual({ ok: true, error: null })
    expect(sent.at(-1)?.event).toBe('test')

    const other = await setMemberNotifications(deps, 'alice', {
      kind: 'email',
      config: { email: 'alice@example.test' },
      language: 'en',
      events: [],
    })
    expect(other.channel).toMatchObject({ kind: 'email', config: { email: 'alice@example.test' }, lastSentAt: null })
    expect(other.channel?.id).toBe(bound.channel?.id)

    await deleteMemberNotifications(deps, 'alice')
    await deleteMemberNotifications(deps, 'alice')
    expect((await getMemberNotifications(deps, 'alice')).channel).toBeNull()
  })
})

describe('Settings › Notifications: credentials', () => {
  it("keeps the member's sealed credentials across event changes and shows their webhook secret", async () => {
    const { deps, repo } = setup()
    await expect(revealMemberWebhookSecret(deps, 'alice')).rejects.toBeInstanceOf(ResourceNotFoundError)
    const bound = await setMemberNotifications(deps, 'alice', {
      kind: 'webhook',
      config: { url: 'https://alice.test/hook' },
      language: 'en',
      events: ['request-completed'],
    })
    const { secret } = await revealMemberWebhookSecret(deps, 'alice')
    expect(bound.channel?.config).toEqual({ url: 'https://alice.test/hook', secret: `••••${secret.slice(-4)}` })

    const changed = await setMemberNotifications(deps, 'alice', {
      kind: 'webhook',
      config: {},
      language: 'en',
      events: ['request-rejected'],
    })
    expect(changed.events).toEqual(['request-rejected'])
    expect((await revealMemberWebhookSecret(deps, 'alice')).secret).toBe(secret)

    await setMemberNotifications(deps, 'alice', {
      kind: 'bark',
      config: { deviceKey: 'alice-device-key' },
      language: 'en',
      events: [],
    })
    const stored = await repo.getMemberChannel('alice')
    expect(stored?.config).toEqual({})
    expect(await opened(stored as NotificationChannelRecord)).toEqual({ deviceKey: 'alice-device-key' })
    await expect(revealMemberWebhookSecret(deps, 'alice')).rejects.toBeInstanceOf(ResourceNotFoundError)
  })
})

describe('sending notifications', () => {
  it("sends a completed request to the requester's own channel [spec: notifications/requester-ready]", async () => {
    const { deps, sent, repo } = setup({ completes: ['req-1'] })
    const bound = await bindAlice(deps)
    await settleRequestForDownload(deps, { id: 'dl-1', status: 'completed', idempotencyKey: 'request:req-1:1' })
    expect(sent).toEqual([
      {
        kind: 'ntfy',
        channelId: bound.channel?.id,
        event: 'request-completed',
        title: '请求入库了',
        text: '《Dune》已经入库，可以看了。',
      },
    ])
    expect((await getMemberNotifications(deps, 'alice')).channel?.sentToday).toBe(1)

    // The requester's column off, or the member not wanting the event, sends nothing.
    await setNotificationRoute(deps, 'request-completed', 'requester', false)
    await settleRequestForDownload(deps, { id: 'dl-1', status: 'completed', idempotencyKey: 'request:req-1:2' })
    await setNotificationRoute(deps, 'request-completed', 'requester', true)
    await bindAlice(deps, ['request-rejected'])
    await settleRequestForDownload(deps, { id: 'dl-1', status: 'completed', idempotencyKey: 'request:req-1:3' })
    expect(sent).toHaveLength(1)
    expect(repo.deliveries.size).toBe(1)
  })

  it('tells the requester and the administrators about a failed download', async () => {
    const { deps, sent } = setup({ requests: [request(), request({ id: 'req-2', downloadId: null })] })
    await bindAlice(deps, ['download-failed'])
    await setNotificationRoute(deps, 'download-failed', 'requester', true)
    const admin = await createNotificationChannel(deps, {
      kind: 'bark',
      label: 'Bark',
      config: { deviceKey: 'k' },
      language: 'en',
    })
    const spec = { title: 'Some.Release.1080p' } as never
    await notifyDownloadFailed(deps, { id: 'dl-1', idempotencyKey: 'x', error: 'no peers', spec, resultName: null })
    await notifyDownloadFailed(deps, {
      id: 'dl-9',
      idempotencyKey: 'request:req-2:5',
      error: null,
      spec,
      resultName: null,
    })
    await notifyDownloadFailed(deps, { id: 'dl-8', idempotencyKey: 'manual', error: 'x', spec, resultName: null })
    expect(sent.map((item) => [item.kind, item.text])).toEqual([
      ['bark', 'Dune failed to download: no peers'],
      ['ntfy', '《Dune》下载失败：no peers'],
      ['bark', 'Dune failed to download.'],
      ['ntfy', '《Dune》下载失败。'],
      ['bark', 'Some.Release.1080p failed to download: x'],
    ])
    expect(admin.id).toBeTruthy()
  })

  it('gathers new episodes of a season for an hour into one message [spec: notifications/new-episodes-hourly]', async () => {
    const followed = request({ follow: true, seasonNumber: 1, mediaKey: 'tmdb:tv:9', status: 'completed' })
    const { deps, sent, enqueued, repo } = setup({ queue: true, requests: [followed] })
    await bindAlice(deps)
    const now = Date.now()
    vi.useFakeTimers({ now })
    try {
      for (const episode of [3, 5, 4]) {
        await notifyDownloadCompleted(
          deps,
          { id: `dl-${episode}`, idempotencyKey: `request:req-1:${now}:e${episode}` },
          [],
        )
      }
      // A season pack or an unrelated download is not a new episode.
      await notifyDownloadCompleted(deps, { id: 'dl-p', idempotencyKey: 'request:req-1:1:pack' }, [])
      await notifyDownloadCompleted(deps, { id: 'dl-x', idempotencyKey: 'request:missing:1:e1' }, [])
    } finally {
      vi.useRealTimers()
    }
    expect(repo.deliveries.size).toBe(1)
    expect(enqueued).toEqual([{ id: [...repo.deliveries.keys()][0], delay: NEW_EPISODE_WINDOW_MS / 1000 }])
    const id = enqueued[0]?.id as string

    await deliverNotification(deps, id, now + 1000)
    expect(sent).toEqual([])
    await deliverNotification(deps, id, now + NEW_EPISODE_WINDOW_MS)
    expect(sent.map((item) => item.text)).toEqual(['《Dune》第 1 季 第 3、4、5 集已经入库。'])
    await deliverNotification(deps, id, now + NEW_EPISODE_WINDOW_MS)
    expect(sent).toHaveLength(1)
  })

  it('tries a failed delivery three times, five minutes apart', async () => {
    const { deps, enqueued, repo } = setup({
      queue: true,
      send: async () => {
        throw new Error('down')
      },
    })
    await createNotificationChannel(deps, {
      kind: 'discord',
      label: 'D',
      config: { url: 'https://discord.test/x' },
      language: 'en',
    })
    await notifyScanUnidentified(deps, 0, '/films')
    expect(repo.deliveries.size).toBe(0)
    await notifyScanUnidentified(deps, 2, '/films')
    const [delivery] = [...repo.deliveries.values()]
    const id = delivery?.id as string
    const start = delivery?.deliverAfter as number
    await deliverNotification(deps, id, start)
    expect(repo.deliveries.get(id)).toMatchObject({ status: 'pending', attempts: 1, error: 'down' })
    await deliverNotification(deps, id, start + 5 * 60 * 1000)
    await deliverNotification(deps, id, start + 10 * 60 * 1000)
    expect(repo.deliveries.get(id)).toMatchObject({ status: 'failed', attempts: 3 })
    expect(enqueued.map((item) => item.delay)).toEqual([0, 300, 300])
    expect((await listNotificationChannels(deps))[0]?.lastError).toBe('down')
  })

  it('sends what is due from the cron when there is no queue, and stranded deliveries when there is', async () => {
    const { deps, sent, repo } = setup()
    const channel = await createNotificationChannel(deps, {
      kind: 'discord',
      label: 'D',
      config: { url: 'https://discord.test/x' },
      language: 'en',
    })
    const base = {
      channelId: channel.id,
      event: 'health' as const,
      groupKey: null,
      payload: { subject: { kind: 'node' as const, name: 'NAS' } },
      status: 'pending' as const,
      attempts: 0,
      createdAt: 0,
      sentAt: null,
      error: null,
    }
    await repo.createDelivery({ ...base, id: 'due', deliverAfter: 1_000 })
    await repo.createDelivery({ ...base, id: 'later', deliverAfter: 50_000 })
    await deliverDueNotifications(deps, 2_000)
    expect(sent.map((item) => item.title)).toEqual(['Node offline'])

    const queued = { ...deps, notificationQueue: { enqueue: vi.fn() } } as Deps
    await deliverDueNotifications(queued, 55_000)
    expect(sent).toHaveLength(1)
    await deliverDueNotifications(queued, 50_000 + 10 * 60 * 1000)
    expect(sent).toHaveLength(2)
  })

  it('is not stopped by a notification that cannot be queued', async () => {
    const { deps, repo } = setup()
    vi.spyOn(repo, 'listChannels').mockRejectedValue(new Error('D1 down'))
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    await notifyRequest(deps, 'request-rejected', request({ status: 'rejected', rejectionReason: 'no' }))
    await notifyDownloadFailed(deps, { id: 'd', idempotencyKey: 'k', error: null, spec: {} as never, resultName: null })
    expect(log).toHaveBeenCalled()
    log.mockRestore()
  })
})

describe('health notifications', () => {
  it('tells the administrators once after three failed checks in a row [spec: notifications/health-three-failures]', async () => {
    const { deps, sent } = setup()
    await createNotificationChannel(deps, {
      kind: 'discord',
      label: 'D',
      config: { url: 'https://discord.test/x' },
      language: 'zh',
    })
    const state = { indexer: 'offline', node: false, used: 950 }
    const full = {
      ...deps,
      indexersRepo: {
        async listEnabled() {
          return [{ id: 'ix', description: 'Knaben', kind: 'knaben', healthStatus: state.indexer }]
        },
      },
      downloadersRepo: {
        async listEnabled() {
          return [
            { id: 'node-1', description: null, node: { lastSeenAt: '2026-12-01', nodeName: 'NAS' }, attachment: null },
            { id: 'never', description: null, node: { lastSeenAt: null }, attachment: null },
            { id: 'hosted', description: null, node: { lastSeenAt: '2026-12-01' }, attachment: {} },
          ]
        },
      },
      downloaderHub: {
        async getStatus(id: string) {
          if (id === 'node-1' && !state.node) throw new Error('hub down')
          return { online: state.node }
        },
      },
      storagesRepo: {
        async listEnabled() {
          return [
            { id: 'st', name: 'Drive', kind: 'zpan' },
            { id: 'quota-less', name: 'S3', kind: 's3' },
          ]
        },
      },
      mediaServerCatalog: {
        async usage() {
          return { storages: [], library: {} }
        },
      },
      storageGateways: {
        zpan: { readQuota: async () => ({ totalBytes: 1000, usedBytes: state.used }) },
        s3: {},
      },
    } as unknown as Deps
    vi.spyOn(await import('./storages'), 'resolveStorageConfig').mockResolvedValue({
      config: { kind: 'zpan' },
    } as never)

    await checkInstanceHealth(full, 'secret')
    await checkInstanceHealth(full, 'secret')
    expect(sent).toEqual([])
    await checkInstanceHealth(full, 'secret')
    expect(sent.map((item) => item.title).sort()).toEqual(['存储快满了', '索引器连不上', '节点离线'])
    await checkInstanceHealth(full, 'secret')
    expect(sent).toHaveLength(3)

    // Recovered, then failing three times more: told again.
    Object.assign(state, { indexer: 'online', node: true, used: 100 })
    await checkInstanceHealth(full, 'secret')
    state.indexer = 'offline'
    for (let check = 0; check < 3; check += 1) await checkInstanceHealth(full, 'secret')
    expect(sent.map((item) => item.title).filter((title) => title === '索引器连不上')).toHaveLength(2)
    expect(sent).toHaveLength(4)
  })
})

describe("a novel's followers", () => {
  it('tells each member following it on their own channel, once each [spec: novels/follow-new-chapters]', async () => {
    const { deps, sent } = setup()
    await setMemberNotifications(deps, 'alice', {
      kind: 'ntfy',
      config: { topic: 'alice' },
      language: 'zh',
      events: ['new-chapter'],
    })
    await setMemberNotifications(deps, 'bob', { kind: 'ntfy', config: { topic: 'bob' }, language: 'en', events: [] })
    await notify(deps, {
      event: 'new-chapter',
      requesterId: 'alice',
      memberIds: ['alice', 'bob'],
      payload: { title: '诡秘之主', count: 2, chapter: '第二章' },
    })
    expect(sent).toEqual([
      expect.objectContaining({
        kind: 'ntfy',
        event: 'new-chapter',
        text: '《诡秘之主》更新了 2 章，最新一章「第二章」。',
      }),
    ])
  })
})
