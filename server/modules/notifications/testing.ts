import { vi } from 'vitest'
import type { InboxMessageRecord, InboxRepo } from './ports'

/** An inbox kept in memory, with its rows open to assertions; `members` stands for identity's list. */
export function memoryInbox(): InboxRepo & { rows: InboxMessageRecord[] } {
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

/** The deps through which a use case's `notify` reaches the inbox: the inbox and the members. */
export function inboxDeps(members: Array<{ id: string; role: 'admin' | 'user' }> = [{ id: 'admin', role: 'admin' }]) {
  const inboxRepo = memoryInbox()
  return { inboxRepo, membersRepo: { list: async () => members as never } }
}
