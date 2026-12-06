import type { InterfaceLanguagePreference } from '@shared/types/identity'
import type { MemberMetadataPreferences } from '@shared/types/library'
import { apiRequest } from './client'

export function setInterfaceLanguage(preference: InterfaceLanguagePreference): Promise<InterfaceLanguagePreference> {
  return apiRequest<InterfaceLanguagePreference>('/api/me/interface-language', 'Failed to save your language.', {
    method: 'PUT',
    body: JSON.stringify(preference),
  })
}

/** The member's own display language for titles, overviews and posters; null takes the instance's default. */
export function getMemberMetadataPreferences(): Promise<MemberMetadataPreferences> {
  return apiRequest<MemberMetadataPreferences>('/api/me/metadata-preferences', 'Failed to load your display language.')
}

export function setMemberMetadataPreferences(
  preferences: MemberMetadataPreferences,
): Promise<MemberMetadataPreferences> {
  return apiRequest<MemberMetadataPreferences>(
    '/api/me/metadata-preferences',
    'Failed to save your display language.',
    {
      method: 'PUT',
      body: JSON.stringify(preferences),
    },
  )
}
