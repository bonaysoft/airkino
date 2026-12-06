import type { InterfaceLanguagePreference } from '@shared/types/identity'
import type { UserSettings } from '../ports'

type AccountDeps = { userSettings: UserSettings }

/** The interface language a member chose for their account; null follows each browser's language. */
export async function getInterfaceLanguage(deps: AccountDeps, userId: string): Promise<InterfaceLanguagePreference> {
  return { language: await deps.userSettings.get(userId, 'interface_language') }
}

export async function setInterfaceLanguage(
  deps: AccountDeps,
  userId: string,
  preference: InterfaceLanguagePreference,
  now = Date.now(),
): Promise<InterfaceLanguagePreference> {
  await deps.userSettings.set(userId, 'interface_language', preference.language, now)
  return preference
}
