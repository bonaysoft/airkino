import type { InterfaceLanguage } from '@shared/types/identity'
import i18n, { browserLanguage, storedLanguage, storeLanguage } from '@/i18n'
import { setInterfaceLanguage } from '@/lib/api/account'

/** What Settings › Account offers: follow the browser, or one of the interface's languages. */
export type InterfaceLanguageChoice = InterfaceLanguage | 'browser'

/**
 * Puts the signed-in account's language in place before the app renders. An account with no
 * choice takes the one this browser made on the signed-out pages (and keeps it), else the
 * browser's own language. Returns the account's choice after that.
 */
export function applyAccountLanguage(chosen: InterfaceLanguage | null): InterfaceLanguage | null {
  if (chosen) {
    storeLanguage(chosen)
    void i18n.changeLanguage(chosen)
    return chosen
  }
  const stored = storedLanguage()
  if (stored) {
    // The visitor picked it themselves before signing in; it becomes the account's choice.
    void setInterfaceLanguage({ language: stored }).catch(() => undefined)
    void i18n.changeLanguage(stored)
    return stored
  }
  void i18n.changeLanguage(browserLanguage())
  return null
}

/** The language switch on the signed-out pages: kept in this browser only. */
export async function chooseSignedOutLanguage(language: InterfaceLanguage) {
  storeLanguage(language)
  await i18n.changeLanguage(language)
}

/** Saves the choice on the account, so every device opens in it; `browser` clears it. */
export async function chooseAccountLanguage(choice: InterfaceLanguageChoice): Promise<InterfaceLanguage | null> {
  const language = choice === 'browser' ? null : choice
  await setInterfaceLanguage({ language })
  storeLanguage(language)
  await i18n.changeLanguage(language ?? browserLanguage())
  return language
}
