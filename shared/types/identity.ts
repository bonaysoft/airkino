export const INTERFACE_LANGUAGES = ['zh-CN', 'en-US'] as const
export type InterfaceLanguage = (typeof INTERFACE_LANGUAGES)[number]

export interface InterfaceLanguagePreference {
  language: InterfaceLanguage | null
}

export interface AppPassword {
  id: string
  name: string
  lastUsedAt: string | null
  createdAt: string
}

export interface CreatedAppPassword extends AppPassword {
  password: string
}

export const APP_PASSWORD_KINDS = ['jellyfin', 'stremio'] as const
export type AppPasswordKind = (typeof APP_PASSWORD_KINDS)[number]

export interface MemberInvitation {
  id: string
  memberId: string
  email: string
  expiresAt: string
  link: string
  mailed: boolean
}
