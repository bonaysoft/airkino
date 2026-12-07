import { describe, expect, it, vi } from 'vitest'
import type { InboxMessageRecord, InboxRepo } from '../ports'
import { type InboxDeps, listInbox, purgeInbox, tellInbox } from './inbox'

function memoryInbox(): InboxRepo & { rows: InboxMessageRecord[] } {
  const rows: InboxMessageRecord[] = []
  return {
    rows,
    async add(record) {
      if (rows.some((row) => row.id === record.id)) return false
      rows.push({ ...record })
      return true
    },
    async findUnreadGroup(userId, groupKey, since) {
      return (
        rows.find(
          (row) => row.userId === userId && row.groupKey === groupKey && row.readAt === null && row.createdAt >= since,
        ) ?? null
      )
    },
    async updatePayload(id, payload) {
      const row = rows.find((item) => item.id === id)
      if (row) row.payload = payload
    },
    async list(userId, before, limit) {
      return rows
        .filter((row) => row.userId === userId && (!before || row.id < before))
        .sort((a, b) => (a.id < b.id ? 1 : -1))
        .slice(0, limit)
    },
    async countUnread(userId) {
      return rows.filter((row) => row.userId === userId && row.readAt === null).length
    },
    async markRead() {
      return true
    },
    async markAllRead() {},
    purge: vi.fn(async () => {}),
  }
}

const members = [
  { id: 'admin-1', role: 'admin' as const },
  { id: 'admin-2', role: 'admin' as const },
  { id: 'alice', role: 'user' as const },
]

function deps(): InboxDeps & { inboxRepo: ReturnType<typeof memoryInbox>; published: unknown[] } {
  const published: unknown[] = []
  return {
    inboxRepo: memoryInbox(),
    membersRepo: { list: async () => members as never },
    liveEvents: {
      async publish(event) {
        published.push(event)
        return { listeners: 1 }
      },
    },
    published,
  }
}

describe('the inbox', () => {
  it('puts a member event in the member’s inbox and an administrators’ event in each administrator’s [spec: notifications/inbox-every-event]', async () => {
    const context = deps()
    await tellInbox(context, { event: 'request-completed', requesterId: 'alice', payload: { title: 'Dune' } }, 1)
    await tellInbox(context, { event: 'request-pending', requesterId: 'alice', payload: { title: 'Alien' } }, 2)
    // A download that failed concerns the requester, and the administrators who can retry it.
    await tellInbox(context, { event: 'download-failed', requesterId: 'admin-1', payload: { title: 'Heat' } }, 3)

    expect(context.inboxRepo.rows.map((row) => [row.userId, row.event, row.link])).toEqual([
      ['alice', 'request-completed', '/requests'],
      ['admin-1', 'request-pending', '/admin/requests'],
      ['admin-2', 'request-pending', '/admin/requests'],
      ['admin-1', 'download-failed', '/requests'],
      ['admin-2', 'download-failed', '/admin/downloaders'],
    ])
    expect(context.published).toEqual([{ type: 'inbox.changed' }, { type: 'inbox.changed' }, { type: 'inbox.changed' }])
  })

  it('merges new episodes of one season within the hour into one unread message [spec: notifications/inbox-new-episodes]', async () => {
    const context = deps()
    const hour = 60 * 60 * 1000
    for (const [episode, at] of [
      [3, 0],
      [1, 10 * 60 * 1000],
      [2, 50 * 60 * 1000],
    ] as const) {
      await tellInbox(
        context,
        {
          event: 'new-episode',
          requesterId: 'alice',
          groupKey: 'new-episode:request-1',
          payload: { title: 'Severance', seasonNumber: 2, episodes: [episode] },
        },
        hour + at,
      )
    }
    expect(context.inboxRepo.rows).toHaveLength(1)
    const page = await listInbox(context, 'alice', { language: 'en' })
    expect(page.items).toEqual([
      expect.objectContaining({
        title: 'New episodes',
        text: 'Severance season 2 episodes 1, 2, 3 arrived in the library.',
        read: false,
      }),
    ])
  })

  it('tells once what is told twice under one key', async () => {
    const context = deps()
    const input = {
      event: 'download-failed' as const,
      requesterId: 'alice',
      onceKey: 'download-failed:d1',
      payload: { title: 'Heat' },
    }
    await tellInbox(context, input, 1)
    await tellInbox(context, input, 2)
    expect(context.inboxRepo.rows.filter((row) => row.userId === 'alice')).toHaveLength(1)
    expect(context.published).toHaveLength(1)
  })

  it('purges messages older than 90 days and beyond each member’s newest 500 [spec: notifications/inbox-retention]', async () => {
    const context = deps()
    await purgeInbox(context, 100 * 24 * 60 * 60 * 1000)
    expect(context.inboxRepo.purge).toHaveBeenCalledWith(10 * 24 * 60 * 60 * 1000, 500)
  })
})
