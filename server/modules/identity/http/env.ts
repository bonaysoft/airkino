import type { RouteEnv } from '@server/kernel/http'
import type { SiteSettings } from '@server/modules/platform'
import type { Accounts, AppPasswordsRepo, AuthenticatedUser, MembersRepo, UserSettings } from '../ports'

/** What the identity routes need of the server. */
export interface IdentityRouteDeps {
  accounts: Accounts
  appPasswordsRepo: AppPasswordsRepo
  membersRepo: MembersRepo
  userSettings: UserSettings
  siteSettings: SiteSettings
}

export type IdentityEnv = RouteEnv<IdentityRouteDeps, { user: AuthenticatedUser }>
