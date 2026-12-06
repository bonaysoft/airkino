// The identity module: accounts, members, the credentials their clients hold, and each
// member's settings (ADR 0024).

import type { Accounts, AppPasswordsRepo, MembersRepo, UserSettings } from './ports'

export { hashSecret } from './domain/credentials'
export { accountRoutes } from './http/account'
export { appPasswordRoutes } from './http/app-passwords'
export { authRoutes } from './http/auth'
export { memberRemovalRoutes } from './http/members'
export { requireAuthMiddleware } from './http/middleware'
export { identityOpenApiPaths, identityOpenApiSchemas } from './http/openapi'
export type { AppTokenRecord, AuthenticatedUser, Mailer, MediaServerUser, MemberRecord, UserSettings } from './ports'
export { resolveAppPasswordSession, signInWithAppPassword, signOutAppPasswordSession } from './usecases/app-passwords'
export {
  changeMemberRole,
  countedMembers,
  MemberSelfChangeError,
  memberRemoved,
  purgeRemovedMembers,
} from './usecases/members'

/** What the identity module gives the rest of the server. */
export interface Identity {
  accounts: Accounts
  membersRepo: MembersRepo
  appPasswordsRepo: AppPasswordsRepo
  userSettings: UserSettings
}
