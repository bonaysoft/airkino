import type { InterfaceLanguagePreference } from '@shared/types'
import type { Deps } from './deps'

/** The interface language a member chose for their account; null follows each browser's language. */
export async function getInterfaceLanguage(deps: Deps, userId: string): Promise<InterfaceLanguagePreference> {
  return { language: await deps.accountPreferencesRepo.getInterfaceLanguage(userId) }
}

export async function setInterfaceLanguage(
  deps: Deps,
  userId: string,
  preference: InterfaceLanguagePreference,
): Promise<InterfaceLanguagePreference> {
  await deps.accountPreferencesRepo.setInterfaceLanguage(userId, preference.language)
  return preference
}
