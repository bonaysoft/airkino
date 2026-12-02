import type { InterfaceLanguage } from '@shared/types'

export const MIN_PASSWORD_LENGTH = 8

export interface AuthenticatedUser {
  id: string
  name: string
  email: string | null
  image: string | null
  role: 'admin' | 'user'
  /** An administrator chose this member's password; they must pick their own before using Airkino. */
  mustChangePassword: boolean
  /** The interface language they chose for their account; null follows the browser. */
  interfaceLanguage: InterfaceLanguage | null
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

export interface IdentityRepo {
  /** The user an external identity's DPoP Agent tokens act for, if one was linked. */
  findUserByExternalIdentity(issuer: string, subject: string): Promise<AuthenticatedUser | 'disabled' | null>
  recordDpopProof(
    issuer: string,
    proofJti: string,
    keyThumbprint: string,
    expiresAt: string,
    now: string,
  ): Promise<boolean>
}

export interface DpopTokenPrincipal {
  issuer: string
  subject: string
  scopes: string[]
  actor: { sub: string }
  proofJti: string
  keyThumbprint: string
  replayExpiresAt: string
}

export interface DpopTokenValidator {
  validate(request: Request): Promise<DpopTokenPrincipal>
}

export class DpopCredentialError extends Error {
  constructor(
    readonly kind: 'invalid_token' | 'invalid_dpop_proof',
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options)
    this.name = 'DpopCredentialError'
  }
}

export class SamePasswordError extends Error {
  constructor() {
    super('The new password must differ from the current one.')
    this.name = 'SamePasswordError'
  }
}

/** The first visit to a fresh instance creates its administrator. */
export async function setUpFirstAdministrator(
  accounts: Accounts,
  account: NewAccount,
  headers: Headers,
): Promise<Headers | null> {
  return accounts.createFirstAdministrator(normalizeAccount(account), headers)
}

/** A member whose password an administrator chose replaces it with one only they know. */
export async function chooseOwnPassword(accounts: Accounts, userId: string, password: string): Promise<void> {
  if (!(await accounts.replacePassword(userId, password))) throw new SamePasswordError()
}

function normalizeAccount(account: NewAccount): NewAccount {
  return { name: account.name.trim(), email: account.email.trim().toLowerCase(), password: account.password }
}

export async function hashSecret(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return bytesToBase64Url(new Uint8Array(digest))
}

function bytesToBase64Url(value: Uint8Array): string {
  let binary = ''
  for (const byte of value) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')
}
