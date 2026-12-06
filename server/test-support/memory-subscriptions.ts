import type { DueSubscriptionRecord, SubscriptionRecord, SubscriptionsRepo } from '@server/usecases/ports'

/** The subscriptions repository's rules, kept in memory for use-case tests. */
export function memorySubscriptions(admins: ReadonlySet<string> = new Set()) {
  const follows: SubscriptionRecord[] = []
  const find = (userId: string, subjectKey: string) =>
    follows.find((item) => item.userId === userId && item.subjectKey === subjectKey)
  const copy = (record: SubscriptionRecord) => ({ ...record, display: { ...record.display } })
  const repo: SubscriptionsRepo = {
    async listForUser(userId, subject) {
      return follows
        .filter((item) => item.userId === userId && (!subject || item.subject === subject))
        .sort((a, b) => Number(a.endedAt !== null) - Number(b.endedAt !== null) || b.createdAt - a.createdAt)
        .map(copy)
    },
    async followedSubjectKeys(subjectKeys) {
      return new Set(
        subjectKeys.filter((key) => follows.some((item) => item.subjectKey === key && item.endedAt === null)),
      )
    },
    async listLive(subject, limit) {
      return follows.filter((item) => item.subject === subject && item.endedAt === null).slice(0, limit)
    },
    async get(userId, subjectKey) {
      const found = find(userId, subjectKey)
      return found ? copy(found) : null
    },
    async follow(record) {
      const found = find(record.userId, record.subjectKey)
      if (!found) {
        follows.push(copy(record))
        return copy(record)
      }
      const ended = found.endedAt !== null
      Object.assign(found, {
        mode: record.mode,
        scope: record.scope,
        bookFormats: record.bookFormats,
        display: record.display,
        newCount: ended ? 0 : found.newCount,
        known: ended ? record.known : found.known,
        createdAt: ended ? record.createdAt : found.createdAt,
        nextCheckAt: record.nextCheckAt,
        endedAt: null,
      })
      return copy(found)
    },
    async update(id, patch) {
      const found = follows.find((item) => item.id === id)
      if (!found) return null
      Object.assign(found, patch)
      return copy(found)
    },
    async remove(userId, subjectKey) {
      const at = follows.findIndex((item) => item.userId === userId && item.subjectKey === subjectKey)
      if (at < 0) return null
      return follows.splice(at, 1)[0] ?? null
    },
    async markSeen(userId, subjectKey) {
      const found = find(userId, subjectKey)
      if (found) found.newCount = 0
      return Boolean(found)
    },
    async listDue(now, limit) {
      return follows
        .filter((item) => item.endedAt === null && item.nextCheckAt !== null && item.nextCheckAt <= now)
        .sort((a, b) => (a.nextCheckAt ?? 0) - (b.nextCheckAt ?? 0))
        .slice(0, limit)
        .map((item): DueSubscriptionRecord => ({ ...copy(item), followerIsAdmin: admins.has(item.userId) }))
    },
    async recordCheck(id, check) {
      const found = follows.find((item) => item.id === id)
      if (!found) return
      Object.assign(found, {
        known: check.known ? [...check.known] : null,
        newCount: found.newCount + check.added,
        checkedAt: check.checkedAt,
        nextCheckAt: check.nextCheckAt,
      })
    },
  }
  return { repo, follows }
}
