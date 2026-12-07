import type { RouteEnv } from '@server/kernel/http'
import type { Events, SiteSettings } from '@server/modules/platform'
import type { Accounts, AppPasswordsRepo, AuthenticatedUser, MembersRepo, UserSettings } from '../ports'

export interface IdentityRouteDeps {
  accounts: Accounts
  appPasswordsRepo: AppPasswordsRepo
  membersRepo: MembersRepo
  userSettings: UserSettings
  siteSettings: SiteSettings
  events: Events
}

export type IdentityEnv = RouteEnv<IdentityRouteDeps, { user: AuthenticatedUser }>
