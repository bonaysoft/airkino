import { generateUuidV7 } from '@server/kernel/domain/uuidv7'
import { hashSecret } from '../domain/credentials'
import type { AppPasswordClient, AppPasswordRecord, AppPasswordsRepo, MediaServerUser } from '../ports'

type Deps = { appPasswordsRepo: AppPasswordsRepo }

const PASSWORD_ALPHABET = 'abcdefghijklmnopqrstuvwxyz'
const PASSWORD_GROUPS = 5
const PASSWORD_GROUP_LENGTH = 4

/**
 * Creates an app password for a person. The password is returned only here; Airkino keeps
 * its hash. It is lowercase letters in groups (about 94 bits) so it can be typed on a TV.
 */
export async function createAppPassword(
  deps: Deps,
  userId: string,
  name: string,
  now = Date.now(),
): Promise<{ record: AppPasswordRecord; password: string }> {
  const password = generatePassword()
  const record: AppPasswordRecord = {
    id: generateUuidV7(now),
    userId,
    name,
    lastUsedAt: null,
    createdAt: now,
    updatedAt: now,
  }
  await deps.appPasswordsRepo.create(record, await hashSecret(password))
  return { record, password }
}

export function listAppPasswords(deps: Deps, userId: string): Promise<AppPasswordRecord[]> {
  return deps.appPasswordsRepo.listForUser(userId)
}

/** Revokes a password: it no longer signs in, and the clients signed in with it are signed out. */
export function deleteAppPassword(deps: Deps, userId: string, id: string, now = Date.now()): Promise<boolean> {
  return deps.appPasswordsRepo.delete(userId, id, now)
}

/**
 * Signs a Jellyfin client in with a username and an app password, and opens a session for it.
 * Returns null when the password is not a live one of the person with that name.
 */
export async function signInWithAppPassword(
  deps: Deps,
  input: { username: string; password: string; client: AppPasswordClient },
  now = Date.now(),
): Promise<{ user: MediaServerUser; accessToken: string } | null> {
  const found = await deps.appPasswordsRepo.findBySecret(await hashSecret(normalizePassword(input.password)))
  if (!found || !sameName(found.user.name, input.username)) return null
  const accessToken = randomToken()
  await deps.appPasswordsRepo.createSession({
    id: generateUuidV7(now),
    appPasswordId: found.password.id,
    tokenHash: await hashSecret(accessToken),
    client: input.client,
    now,
  })
  return { user: found.user, accessToken }
}

/** The person behind a Jellyfin access token, or null when its session has ended. */
export async function resolveAppPasswordSession(deps: Deps, accessToken: string): Promise<MediaServerUser | null> {
  return deps.appPasswordsRepo.findSessionUser(await hashSecret(accessToken))
}

export async function signOutAppPasswordSession(deps: Deps, accessToken: string, now = Date.now()): Promise<void> {
  await deps.appPasswordsRepo.revokeSession(await hashSecret(accessToken), now)
}

function generatePassword(): string {
  const bytes = new Uint8Array(PASSWORD_GROUPS * PASSWORD_GROUP_LENGTH)
  crypto.getRandomValues(bytes)
  const letters = [...bytes].map((byte) => PASSWORD_ALPHABET[byte % PASSWORD_ALPHABET.length])
  const groups: string[] = []
  for (let i = 0; i < letters.length; i += PASSWORD_GROUP_LENGTH) {
    groups.push(letters.slice(i, i + PASSWORD_GROUP_LENGTH).join(''))
  }
  return groups.join('-')
}

/** Clients may send the password with other casing or without its dashes. */
function normalizePassword(password: string): string {
  const letters = password.toLowerCase().replace(/[^a-z]/gu, '')
  const groups: string[] = []
  for (let i = 0; i < letters.length; i += PASSWORD_GROUP_LENGTH)
    groups.push(letters.slice(i, i + PASSWORD_GROUP_LENGTH))
  return groups.join('-')
}

function sameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

function randomToken(): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}
