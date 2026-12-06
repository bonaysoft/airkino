// The identity module: accounts, members, the credentials their clients hold, and each
// member's settings (ADR 0024).
import type { Accounts, AppPasswordsRepo, MembersRepo, UserSettings } from './ports'

export { hashSecret, MIN_PASSWORD_LENGTH } from './domain/credentials'
export { accountRoutes } from './http/account'
export { appPasswordRoutes } from './http/app-passwords'
export { authRoutes } from './http/auth'
export { memberRemovalRoutes } from './http/members'
export { requireAuthMiddleware } from './http/middleware'
export { identityOpenApiPaths, identityOpenApiSchemas } from './http/openapi'
export type {
  Accounts,
  AppPasswordClient,
  AppPasswordRecord,
  AppPasswordsRepo,
  AppTokenRecord,
  AuthenticatedUser,
  LocalSession,
  Mailer,
  MediaServerUser,
  MemberDeviceRecord,
  MemberRecord,
  MembersRepo,
  NewAccount,
  UserSettings,
  UserSettingsRepo,
} from './ports'
export { createMemoryUserSettings, createMemoryUserSettingsRepo } from './testing'
export { getInterfaceLanguage, setInterfaceLanguage } from './usecases/account'
export { chooseOwnPassword, SamePasswordError, setUpFirstAdministrator } from './usecases/accounts'
export {
  createAppPassword,
  deleteAppPassword,
  listAppPasswords,
  resolveAppPasswordSession,
  signInWithAppPassword,
  signOutAppPasswordSession,
} from './usecases/app-passwords'
export {
  changeMemberRole,
  countedMembers,
  MemberSelfChangeError,
  memberRemoved,
  purgeRemovedMembers,
  REMOVED_MEMBER_RETENTION_MS,
  removeMember,
} from './usecases/members'
export { createUserSettings } from './usecases/user-settings'

/** What the identity module gives the rest of the server. */
export interface Identity {
  accounts: Accounts
  membersRepo: MembersRepo
  appPasswordsRepo: AppPasswordsRepo
  userSettings: UserSettings
}
