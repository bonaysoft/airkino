import { describe, expect, it } from 'vitest'
import type { AppPasswordRecord, AppPasswordsRepo, MediaServerUser } from '../ports'
import {
  createAppPassword,
  deleteAppPassword,
  getAppPassword,
  listAppPasswords,
  resolveAppPasswordSession,
  signInWithAppPassword,
  signOutAppPasswordSession,
} from './app-passwords'

const alice: MediaServerUser = { id: 'user-alice', name: 'Alice', role: 'user' }
const client = { client: 'Infuse', device: 'TV', deviceId: 'tv-1', version: '8.0' }

function fakeRepo() {
  const passwords = new Map<string, { record: AppPasswordRecord; secretHash: string; deleted: boolean }>()
  const sessions = new Map<string, { appPasswordId: string; revoked: boolean }>()
  const repo: Pick<
    AppPasswordsRepo,
    | 'create'
    | 'listForUser'
    | 'getForUser'
    | 'delete'
    | 'findBySecret'
    | 'createSession'
    | 'findSessionUser'
    | 'revokeSession'
    | 'getUser'
    | 'listUsers'
  > = {
    async create(record, secretHash) {
      passwords.set(record.id, { record, secretHash, deleted: false })
    },
    async listForUser(userId, window) {
      const owned = [...passwords.values()].filter((p) => p.record.userId === userId && !p.deleted).map((p) => p.record)
      return { items: owned.slice(window.offset, window.offset + window.limit), total: owned.length }
    },
    async getForUser(userId, id) {
      const entry = passwords.get(id)
      return entry && !entry.deleted && entry.record.userId === userId ? entry.record : null
    },
    async delete(userId, id) {
      const entry = passwords.get(id)
      if (!entry || entry.deleted || entry.record.userId !== userId) return false
      entry.deleted = true
      return true
    },
    async findBySecret(secretHash) {
      const entry = [...passwords.values()].find((p) => p.secretHash === secretHash && !p.deleted)
      return entry ? { password: entry.record, user: alice } : null
    },
    async createSession(input) {
      sessions.set(input.tokenHash, { appPasswordId: input.appPasswordId, revoked: false })
      const entry = passwords.get(input.appPasswordId)
      if (entry) entry.record = { ...entry.record, lastUsedAt: input.now }
    },
    async findSessionUser(tokenHash) {
      const session = sessions.get(tokenHash)
      if (!session || session.revoked || passwords.get(session.appPasswordId)?.deleted) return null
      return alice
    },
    async revokeSession(tokenHash) {
      const session = sessions.get(tokenHash)
      if (session) session.revoked = true
    },
    async getUser() {
      return alice
    },
    async listUsers() {
      return [alice]
    },
  }
  return { deps: { appPasswordsRepo: repo as AppPasswordsRepo }, passwords }
}

describe('app passwords', () => {
  it('creates a typeable password and stores only its hash', async () => {
    const { deps, passwords } = fakeRepo()
    const { record, password } = await createAppPassword(deps, alice.id, 'TV', 1_000)
    expect(password).toMatch(/^[a-z]{4}(?:-[a-z]{4}){4}$/u)
    expect(record).toMatchObject({ userId: alice.id, name: 'TV', lastUsedAt: null, createdAt: 1_000 })
    expect(passwords.get(record.id)?.secretHash).not.toContain(password)
    expect(await listAppPasswords(deps, alice.id, { limit: 20, offset: 0 })).toEqual({ items: [record], total: 1 })
  })

  it("reads one of the member's passwords, and not another member's or a deleted one", async () => {
    const { deps } = fakeRepo()
    const { record } = await createAppPassword(deps, alice.id, 'TV', 1_000)
    expect(await getAppPassword(deps, alice.id, record.id)).toEqual(record)
    expect(await getAppPassword(deps, 'user-bob', record.id)).toBeNull()
    await deleteAppPassword(deps, alice.id, record.id, 2_000)
    expect(await getAppPassword(deps, alice.id, record.id)).toBeNull()
  })

  it('signs a client in by name and password, in any casing and without dashes', async () => {
    const { deps } = fakeRepo()
    const { password } = await createAppPassword(deps, alice.id, 'TV')
    const typed = password.replaceAll('-', '').toUpperCase()
    const result = await signInWithAppPassword(deps, { username: ' alice ', password: typed, client }, 2_000)
    expect(result?.user).toEqual(alice)
    expect(result?.accessToken).toMatch(/^[0-9a-f]{64}$/u)
    expect(await resolveAppPasswordSession(deps, result?.accessToken ?? '')).toEqual(alice)
    expect((await listAppPasswords(deps, alice.id, { limit: 20, offset: 0 })).items[0].lastUsedAt).toBe(2_000)
  })

  it('refuses another name, a wrong password, and a revoked password', async () => {
    const { deps } = fakeRepo()
    const { record, password } = await createAppPassword(deps, alice.id, 'TV')
    expect(await signInWithAppPassword(deps, { username: 'bob', password, client })).toBeNull()
    expect(await signInWithAppPassword(deps, { username: 'alice', password: 'nope', client })).toBeNull()
    const session = await signInWithAppPassword(deps, { username: 'alice', password, client })

    expect(await deleteAppPassword(deps, 'someone-else', record.id)).toBe(false)
    expect(await deleteAppPassword(deps, alice.id, record.id)).toBe(true)
    expect(await signInWithAppPassword(deps, { username: 'alice', password, client })).toBeNull()
    expect(await resolveAppPasswordSession(deps, session?.accessToken ?? '')).toBeNull()
  })

  it('ends a session when the client signs out', async () => {
    const { deps } = fakeRepo()
    const { password } = await createAppPassword(deps, alice.id, 'TV')
    const session = await signInWithAppPassword(deps, { username: 'Alice', password, client })
    await signOutAppPasswordSession(deps, session?.accessToken ?? '')
    expect(await resolveAppPasswordSession(deps, session?.accessToken ?? '')).toBeNull()
  })
})
