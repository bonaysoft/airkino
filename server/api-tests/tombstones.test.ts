// Removing a subscription, a connector or a notification channel leaves its row as a tombstone
// (database@1), and what is added after it starts again as a new row.
import { env } from 'cloudflare:test'
import { createDeps } from '@server/composition'
import { movieKey } from '@server/modules/library'
import { subscriptionRecord } from '@server/modules/subscriptions/testing'
import { describe, expect, it } from 'vitest'
import { testLibrary } from './library-fixtures'

async function member(userId: string, now: number) {
  await env.DB.prepare(
    `INSERT INTO users (id, name, email, role, disabled, created_at, updated_at)
     VALUES (?, ?, ?, 'user', 0, ?, ?)`,
  )
    .bind(userId, userId, `${userId}@airkino.test`, now, now)
    .run()
}

async function film(tmdbId: number): Promise<string> {
  const [itemId] = await testLibrary().libraryCatalog.describe({
    collection: 'movies',
    items: [{ key: movieKey(tmdbId), card: { title: `Film ${tmdbId}` } }],
  })
  return itemId as string
}

describe('tombstones', () => {
  it('keeps a removed subscription and what it handled as tombstones, and a new one starts afresh', async () => {
    const now = Date.now()
    await member('tomb-subscriber', now)
    const deps = createDeps(env)
    const record = subscriptionRecord({
      userId: 'tomb-subscriber',
      source: 'list',
      sourceKey: 'tmdb:9001',
      action: 'notify',
      createdAt: now,
      updatedAt: now,
    })
    const first = await deps.subscriptionsRepo.subscribe(record)
    const itemId = await film(9001)
    await deps.subscriptionsRepo.recordItems(first.id, [{ itemId, state: 'seen' }], now)

    // A work the source no longer lists is forgotten, and new again when it comes back.
    await deps.subscriptionsRepo.forgetItemsExcept(first.id, [])
    expect((await deps.subscriptionsRepo.items(first.id)).size).toBe(0)
    await deps.subscriptionsRepo.recordItems(first.id, [{ itemId, state: 'seen' }], now + 1)
    expect((await deps.subscriptionsRepo.items(first.id)).get(itemId)?.firstSeenAt).toBe(now + 1)

    expect((await deps.subscriptionsRepo.remove(first.id))?.id).toBe(first.id)
    expect(await deps.subscriptionsRepo.get(first.id)).toBeNull()
    expect(await deps.subscriptionsRepo.listForUser('tomb-subscriber')).toEqual([])
    expect(await deps.subscriptionsRepo.remove(first.id)).toBeNull()

    const again = await deps.subscriptionsRepo.subscribe({ ...record, id: crypto.randomUUID() })
    expect(again.id).not.toBe(first.id)
    expect((await deps.subscriptionsRepo.items(again.id)).size).toBe(0)
    const rows = await env.DB.prepare(
      'SELECT deleted_at IS NOT NULL AS removed FROM subscriptions WHERE user_id = ? ORDER BY created_at',
    )
      .bind('tomb-subscriber')
      .all<{ removed: number }>()
    expect(rows.results.map((row) => row.removed).sort()).toEqual([0, 1])
    const handled = await env.DB.prepare(
      'SELECT COUNT(*) AS count FROM subscription_items WHERE subscription_id = ? AND deleted_at IS NOT NULL',
    )
      .bind(first.id)
      .first<{ count: number }>()
    expect(handled?.count).toBe(2)
  })

  it('tombstones a removed connector, and connecting again makes a new one', async () => {
    const now = Date.now()
    await member('tomb-connector', now)
    const deps = createDeps(env)
    const input = {
      externalAccountId: 'acct',
      displayName: 'Account',
      avatarUrl: null,
      settings: {},
      credentialsEncrypted: null,
      status: 'connected' as const,
      enabled: true,
    }
    const connector = await deps.connectorsRepo.save('tomb-connector', 'trakt', input)
    expect(await deps.connectorsRepo.listEnabled()).toHaveLength(1)
    expect(await deps.connectorsRepo.delete('tomb-connector', connector.id, connector.updatedAt)).toBe(true)
    expect(await deps.connectorsRepo.get('tomb-connector', connector.id)).toBeNull()
    expect(await deps.connectorsRepo.listEnabled()).toEqual([])

    const again = await deps.connectorsRepo.save('tomb-connector', 'trakt', input)
    expect(again.id).not.toBe(connector.id)
    expect(Date.parse(again.createdAt)).toBeGreaterThanOrEqual(now)
  })

  it('tombstones a removed notification channel with what was still on its way to it', async () => {
    const now = Date.now()
    const notifications = createDeps(env).notificationsRepo
    if (!notifications) throw new Error('The notifications repository is wired over D1.')
    const channel = {
      id: crypto.randomUUID(),
      userId: null,
      kind: 'ntfy' as const,
      label: 'Phone',
      config: { url: 'https://ntfy.example/topic' },
      secretsEncrypted: null,
      secretHints: {},
      language: 'en' as const,
      events: null,
      createdAt: now,
      updatedAt: now,
      lastSentAt: null,
      lastError: null,
    }
    await notifications.saveChannel(channel)
    await notifications.createDelivery({
      id: crypto.randomUUID(),
      channelId: channel.id,
      event: 'request-completed',
      groupKey: null,
      payload: {} as never,
      status: 'pending',
      attempts: 0,
      deliverAfter: now,
      createdAt: now,
      sentAt: null,
      error: null,
    })
    expect(await notifications.listDueDeliveries(now + 1, 10)).toHaveLength(1)

    await notifications.deleteChannel(channel.id)
    expect(await notifications.getChannel(channel.id)).toBeNull()
    expect(await notifications.listChannels()).toEqual([])
    expect(await notifications.listDueDeliveries(now + 1, 10)).toEqual([])
    const kept = await env.DB.prepare(
      'SELECT COUNT(*) AS count FROM notification_channels WHERE deleted_at IS NOT NULL',
    ).first<{
      count: number
    }>()
    expect(kept?.count).toBe(1)
  })
})
