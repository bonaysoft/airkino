import { createMemoryJobsRepo, createMemorySiteSettings } from '@server/modules/platform/testing'
import { describe, expect, it } from 'vitest'
import type { NotificationChannelRecord, NotificationsRepo } from '../ports'
import { getNotificationChannel, getNotificationTest, type NotificationTestDeps } from './notifications'

const DAY_MS = 24 * 60 * 60 * 1000
const NOW = Date.UTC(2026, 11, 7, 15)

function channel(overrides: Partial<NotificationChannelRecord> = {}): NotificationChannelRecord {
  return {
    id: 'channel-1',
    userId: null,
    kind: 'ntfy',
    label: 'Phones',
    config: { serverUrl: 'https://ntfy.sh', topic: 'airkino' },
    secretsEncrypted: null,
    secretHints: { token: '••••abcd' },
    language: 'en',
    events: null,
    createdAt: Date.UTC(2026, 11, 1),
    updatedAt: Date.UTC(2026, 11, 1),
    lastSentAt: Date.UTC(2026, 11, 7, 9),
    lastError: null,
    ...overrides,
  }
}

function fakeDeps(channels: NotificationChannelRecord[], sentAt: Array<{ channelId: string; at: number }> = []) {
  const jobsRepo = createMemoryJobsRepo()
  const repo: Pick<NotificationsRepo, 'getChannel' | 'countSentSince'> = {
    getChannel: async (id) => channels.find((item) => item.id === id) ?? null,
    countSentSince: async (since) => {
      const counts: Record<string, number> = {}
      for (const sent of sentAt) if (sent.at >= since) counts[sent.channelId] = (counts[sent.channelId] ?? 0) + 1
      return counts
    },
  }
  const deps = {
    notificationsRepo: repo as NotificationsRepo,
    siteSettings: createMemorySiteSettings(),
    jobsRepo,
  } as unknown as NotificationTestDeps
  return { deps, jobsRepo }
}

describe('notification channels', () => {
  it('reads an administrators’ channel with what it sent since the start of today', async () => {
    const startOfToday = Date.UTC(2026, 11, 7)
    const { deps } = fakeDeps(
      [channel(), channel({ id: 'channel-2' })],
      [
        { channelId: 'channel-1', at: startOfToday - 1 },
        { channelId: 'channel-1', at: startOfToday },
        { channelId: 'channel-1', at: NOW - 1 },
        { channelId: 'channel-2', at: NOW - 2 },
      ],
    )

    await expect(getNotificationChannel(deps, 'channel-1', NOW)).resolves.toEqual({
      id: 'channel-1',
      kind: 'ntfy',
      label: 'Phones',
      config: { serverUrl: 'https://ntfy.sh', topic: 'airkino', token: '••••abcd' },
      language: 'en',
      sentToday: 2,
      lastSentAt: '2026-12-07T09:00:00.000Z',
      lastError: null,
      createdAt: '2026-12-01T00:00:00.000Z',
    })
  })

  it('counts nothing for a channel that sent nothing today', async () => {
    const { deps } = fakeDeps([channel()], [{ channelId: 'channel-1', at: NOW - DAY_MS }])
    await expect(getNotificationChannel(deps, 'channel-1', NOW)).resolves.toMatchObject({ sentToday: 0 })
  })

  it('does not read a member’s channel or a missing one as an administrators’ channel', async () => {
    const { deps } = fakeDeps([channel({ id: 'mine', userId: 'alice' })])
    await expect(getNotificationChannel(deps, 'mine', NOW)).rejects.toThrow('Notification channel not found.')
    await expect(getNotificationChannel(deps, 'missing', NOW)).rejects.toThrow('Notification channel not found.')
  })

  it('refuses when notifications are not configured', async () => {
    const deps = { siteSettings: createMemorySiteSettings() } as unknown as NotificationTestDeps
    await expect(getNotificationChannel(deps, 'channel-1', NOW)).rejects.toThrow('Notifications are not configured.')
  })
})

describe('notification tests', () => {
  async function seed(jobsRepo: ReturnType<typeof createMemoryJobsRepo>) {
    const base = {
      dedupeKey: null,
      progress: null,
      attempts: 1,
      runAfter: NOW,
      leaseOwner: null,
      leaseExpiresAt: null,
      startedAt: NOW,
      createdAt: NOW - 1_000,
      updatedAt: NOW,
    }
    await jobsRepo.insert({
      ...base,
      id: 'admin-test',
      kind: 'notification_test',
      payload: { channelId: 'channel-1', userId: null },
      status: 'failed',
      result: { ok: false, error: 'HTTP 500' },
      error: 'HTTP 500',
      requestedByUserId: null,
      finishedAt: NOW,
    })
    await jobsRepo.insert({
      ...base,
      id: 'alice-test',
      kind: 'notification_test',
      payload: { channelId: 'alice-channel', userId: 'alice' },
      status: 'succeeded',
      result: { ok: true, error: null },
      error: null,
      requestedByUserId: 'alice',
      finishedAt: null,
    })
    await jobsRepo.insert({
      ...base,
      id: 'other-job',
      kind: 'license_sync',
      payload: { channelId: 'channel-1', userId: null },
      status: 'succeeded',
      result: null,
      error: null,
      requestedByUserId: null,
      finishedAt: NOW,
    })
  }

  it('reads an administrators’ test only through the channel it tested', async () => {
    const { deps, jobsRepo } = fakeDeps([])
    await seed(jobsRepo)

    await expect(getNotificationTest(deps, { channelId: 'channel-1' }, 'admin-test')).resolves.toEqual({
      id: 'admin-test',
      ok: false,
      error: 'HTTP 500',
      sentAt: new Date(NOW).toISOString(),
    })
    await expect(getNotificationTest(deps, { channelId: 'channel-2' }, 'admin-test')).resolves.toBeNull()
    await expect(getNotificationTest(deps, { userId: 'alice' }, 'admin-test')).resolves.toBeNull()
  })

  it('reads a member’s test only for that member, never through a channel', async () => {
    const { deps, jobsRepo } = fakeDeps([])
    await seed(jobsRepo)

    await expect(getNotificationTest(deps, { userId: 'alice' }, 'alice-test')).resolves.toEqual({
      id: 'alice-test',
      ok: true,
      error: null,
      sentAt: new Date(NOW - 1_000).toISOString(),
    })
    await expect(getNotificationTest(deps, { userId: 'bob' }, 'alice-test')).resolves.toBeNull()
    await expect(getNotificationTest(deps, { channelId: 'alice-channel' }, 'alice-test')).resolves.toBeNull()
  })

  it('reads no other kind of job, and no missing one, as a test', async () => {
    const { deps, jobsRepo } = fakeDeps([])
    await seed(jobsRepo)

    await expect(getNotificationTest(deps, { channelId: 'channel-1' }, 'other-job')).resolves.toBeNull()
    await expect(getNotificationTest(deps, { channelId: 'channel-1' }, 'missing')).resolves.toBeNull()
  })
})
