import type { RouteEnv } from '@server/kernel/http'
import type { EditionUsage, SiteSettings } from '@server/modules/platform'
import type { Accounts, AppPasswordsRepo, AuthenticatedUser, UserSettings } from '../ports'

/** What the identity routes need of the server. */
export interface IdentityRouteDeps {
  accounts: Accounts
  appPasswordsRepo: AppPasswordsRepo
  userSettings: UserSettings
  siteSettings: SiteSettings
  /** What counts against Community's limits, which the modules after identity pass in. */
  editionUsage: EditionUsage
}

export type IdentityEnv = RouteEnv<IdentityRouteDeps, { user: AuthenticatedUser }>
