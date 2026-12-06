import type { AppPasswordKind } from '@shared/identity'
import type { UserSettingKey, UserSettingValues } from '@shared/settings'

export interface AuthenticatedUser {
  id: string
  name: string
  email: string | null
  image: string | null
  role: 'admin' | 'user'
  /** An administrator chose this member's password; they must pick their own before using Airkino. */
  mustChangePassword: boolean
}

export interface LocalSession {
  id: string
  expiresAt: string
  user: AuthenticatedUser
}

export interface NewAccount {
  name: string
  email: string
  password: string
}

/** Airkino's own accounts (Better Auth): sessions, passwords, passkeys and members. */
export interface Accounts {
  /** Serves the account endpoints under /auth (sign-in, passkeys, sessions, password reset). */
  handle(request: Request): Promise<Response>
  getSession(headers: Headers): Promise<LocalSession | null>
  /** True until the first account exists. */
  setupRequired(): Promise<boolean>
  /**
   * Creates the administrator when no account exists yet, and signs them in.
   * Returns the sign-in cookies, or null when an account already exists.
   */
  createFirstAdministrator(account: NewAccount, headers: Headers): Promise<Headers | null>
  /** Replaces the user's password; false when the new password equals the current one. */
  replacePassword(userId: string, password: string): Promise<boolean>
  /** Whether a forgotten password can be reset by email (a mail sender is configured). */
  readonly passwordResetByEmail: boolean
}

/** Sends the mail an account needs, such as a password-reset link. */
export interface Mailer {
  send(message: { to: string; subject: string; text: string }): Promise<void>
}

export interface MemberRecord {
  id: string
  name: string
  email: string
  role: 'admin' | 'user'
  mustChangePassword: boolean
  createdAt: number
  /** The latest browser session or Jellyfin client use. */
  lastActiveAt: number | null
}

export type MemberDeviceRecord =
  | { kind: 'browser'; userAgent: string | null; lastSeenAt: number }
  | { kind: 'app'; client: string; device: string; lastSeenAt: number }

/** The members of the library: users an administrator has not removed. */
export interface MembersRepo {
  list(): Promise<MemberRecord[]>
  get(userId: string): Promise<MemberRecord | null>
  setRole(userId: string, role: 'admin' | 'user', now: number): Promise<boolean>
  /** Stops the member signing in, ends their sessions and stamps the removal; their data stays. */
  remove(userId: string, now: number): Promise<boolean>
  /** Deletes the members removed before `before`, with their data; returns how many. */
  purgeRemoved(before: number): Promise<number>
  /** Live browser sessions and Jellyfin clients, most recently seen first. */
  listDevices(userId: string): Promise<MemberDeviceRecord[]>
  /** Films and episodes the member played since `since`. */
  countPlayedSince(userId: string, since: number): Promise<number>
}

export interface MediaServerUser {
  id: string
  name: string
  role: 'admin' | 'user'
}

export interface AppPasswordRecord {
  id: string
  userId: string
  name: string
  lastUsedAt: number | null
  createdAt: number
  updatedAt: number
}

/** The Jellyfin client a session was opened from, as it describes itself. */
export interface AppPasswordClient {
  client: string | null
  device: string | null
  deviceId: string | null
  version: string | null
}

/** A token a member's client holds for good, such as their Stremio addon token: one per member and kind. */
export interface AppTokenRecord {
  /** What the token is derived from with a server secret; replaced when the token is reset. */
  id: string
  userId: string
  secretHash: string
  createdAt: number
}

export interface AppPasswordsRepo {
  create(record: AppPasswordRecord, secretHash: string): Promise<void>
  /** The member's Jellyfin passwords, newest first. */
  listForUser(userId: string): Promise<AppPasswordRecord[]>
  /** Revokes a live password and with it every session opened with it. False when there is none. */
  delete(userId: string, id: string, now: number): Promise<boolean>
  /** The live Jellyfin password with this secret, and its owner when the owner is not disabled. */
  findBySecret(secretHash: string): Promise<{ password: AppPasswordRecord; user: MediaServerUser } | null>
  /** Opens a session for a password and records that the password was used. */
  createSession(input: {
    id: string
    appPasswordId: string
    tokenHash: string
    client: AppPasswordClient
    now: number
  }): Promise<void>
  /** The owner of a session that is open, whose password is live and whose owner is not disabled. */
  findSessionUser(tokenHash: string): Promise<MediaServerUser | null>
  revokeSession(tokenHash: string, now: number): Promise<void>
  getUser(userId: string): Promise<MediaServerUser | null>
  listUsers(): Promise<MediaServerUser[]>
  /** The member's live token of this kind. */
  getToken(kind: AppPasswordKind, userId: string): Promise<AppTokenRecord | null>
  /** Creates the member's token unless they have a live one; returns the live one. */
  ensureToken(kind: AppPasswordKind, record: AppTokenRecord): Promise<AppTokenRecord>
  /** Revokes the member's live token and stores this one in its place. */
  replaceToken(kind: AppPasswordKind, record: AppTokenRecord): Promise<void>
  /** Stores a token's hash again, after the secret it is derived with changed. */
  rehashToken(id: string, secretHash: string, now: number): Promise<void>
  /** The owner of the live token with this secret, unless they are disabled. */
  findTokenUser(kind: AppPasswordKind, secretHash: string): Promise<string | null>
}

export interface UserSettingsRepo {
  /** The setting's JSON, or null when the member has not set it. */
  get(userId: string, key: UserSettingKey): Promise<string | null>
  /** Every member's JSON of the key. */
  list(key: UserSettingKey): Promise<Array<{ userId: string; value: string }>>
  put(userId: string, key: UserSettingKey, value: string, now: number): Promise<void>
  /** Clears the setting; its row stays as a tombstone. */
  delete(userId: string, key: UserSettingKey, now: number): Promise<void>
}

/** A member's settings, each read and written as the type shared/settings.ts gives its key. */
export interface UserSettings {
  /** The member's value, or null when they have not set it. */
  get<K extends UserSettingKey>(userId: string, key: K): Promise<UserSettingValues[K] | null>
  /** Every member's value of the key, by user id. */
  list<K extends UserSettingKey>(key: K): Promise<Map<string, UserSettingValues[K]>>
  /** Sets the member's value; null clears it. */
  set<K extends UserSettingKey>(userId: string, key: K, value: UserSettingValues[K] | null, now: number): Promise<void>
}
