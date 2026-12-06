// Builds the identity module over D1. Only `server/composition.ts` and the API tests import
// this file: it loads Better Auth, drizzle and the schema, which `index.ts` must not, because
// every use case that names a member imports `index.ts`.
import type { AppConfig } from '@server/config'
import type { createDb } from '@server/db/client'
import type { Identity } from './index'
import type { Mailer } from './ports'
import { createAccounts } from './repos/accounts'
import { createAppPasswordsRepo } from './repos/app-passwords'
import { createMembersRepo } from './repos/members'
import { createUserSettingsRepo } from './repos/user-settings'
import { createUserSettings } from './usecases/user-settings'

export { createUserSettingsRepo } from './repos/user-settings'

/** Without a mailer, a forgotten password is reset by an administrator. */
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
export { createCloudflareMailer } from './gateways/mailer'
