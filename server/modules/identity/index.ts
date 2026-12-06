// The identity module: accounts, members, the credentials their clients hold, and each
// member's settings (ADR 0024).
import type { AppConfig } from '@server/config'
import type { createDb } from '@server/db/client'
import type { Accounts, AppPasswordsRepo, Mailer, MembersRepo, UserSettings } from './ports'
import { createAccounts } from './repos/accounts'
import { createAppPasswordsRepo } from './repos/app-passwords'
import { createMembersRepo } from './repos/members'
import { createUserSettingsRepo } from './repos/user-settings'
import { createUserSettings } from './usecases/user-settings'

export { hashSecret, MIN_PASSWORD_LENGTH } from './domain/credentials'
export { accountRoutes } from './http/account'
export { appPasswordRoutes } from './http/app-passwords'
export { authRoutes } from './http/auth'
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
export { createUserSettingsRepo } from './repos/user-settings'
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
  MemberSelfChangeError,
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

/** Builds the identity module over D1. Without a mailer, a forgotten password is reset by an administrator. */
export function createIdentity(
  db: ReturnType<typeof createDb>,
  config: AppConfig,
  mailer: Mailer | undefined,
): Identity {
  const userSettings = createUserSettings(createUserSettingsRepo(db))
  return {
    accounts: createAccounts(db, config, mailer, userSettings),
    membersRepo: createMembersRepo(db),
    appPasswordsRepo: createAppPasswordsRepo(db),
    userSettings,
  }
}
