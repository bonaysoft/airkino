/** The languages Airkino's interface is written in. */
export const INTERFACE_LANGUAGES = ['zh-CN', 'en-US'] as const
export type InterfaceLanguage = (typeof INTERFACE_LANGUAGES)[number]

/** The interface language a member chose for their account; null follows the browser. */
export interface InterfaceLanguagePreference {
  language: InterfaceLanguage | null
}

/** A password a person creates to sign in to the built-in Jellyfin server from a Jellyfin client. */
export interface AppPassword {
  id: string
  name: string
  /** When a client last signed in with it; null when none has yet. */
  lastUsedAt: string | null
  createdAt: string
}

/** An app password as it is created: the only time its secret is returned. */
export interface CreatedAppPassword extends AppPassword {
  password: string
}

/** What an app password is for: signing in from a Jellyfin client, or a member's Stremio addon. */
export const APP_PASSWORD_KINDS = ['jellyfin', 'stremio'] as const
export type AppPasswordKind = (typeof APP_PASSWORD_KINDS)[number]
