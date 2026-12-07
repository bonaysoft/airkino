import { vi } from 'vitest'
import type { InboxMessageRecord, InboxRepo } from './ports'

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
    async list(userId, window) {
      return rows
        .filter((row) => row.userId === userId)
        .sort((a, b) => (a.id < b.id ? 1 : -1))
        .slice(window.offset, window.offset + window.limit)
    },
    async count(userId) {
      return rows.filter((row) => row.userId === userId).length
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

export function inboxDeps(members: Array<{ id: string; role: 'admin' | 'user' }> = [{ id: 'admin', role: 'admin' }]) {
  const inboxRepo = memoryInbox()
  return { inboxRepo, membersRepo: { list: async () => members as never } }
}
