import { describe, expect, it } from 'vitest'
import { getInterfaceLanguage, setInterfaceLanguage } from './account'
import type { Deps } from './deps'
import type { AccountPreferencesRepo } from './ports'

function depsWith(initial: Record<string, 'zh-CN' | 'en-US'> = {}) {
  const languages = new Map(Object.entries(initial))
  const accountPreferencesRepo: AccountPreferencesRepo = {
    async getInterfaceLanguage(userId) {
      return languages.get(userId) ?? null
    },
    async setInterfaceLanguage(userId, language) {
      if (language) languages.set(userId, language)
      else languages.delete(userId)
    },
  }
  return { deps: { accountPreferencesRepo } as unknown as Deps, languages }
}

describe('interface language', () => {
  it('is null until a member chooses, and each member keeps their own', async () => {
    const { deps } = depsWith({ other: 'en-US' })
    expect(await getInterfaceLanguage(deps, 'member')).toEqual({ language: null })
    expect(await setInterfaceLanguage(deps, 'member', { language: 'zh-CN' })).toEqual({ language: 'zh-CN' })
    expect(await getInterfaceLanguage(deps, 'member')).toEqual({ language: 'zh-CN' })
    expect(await getInterfaceLanguage(deps, 'other')).toEqual({ language: 'en-US' })
  })

  it('clears the choice so the browser decides again', async () => {
    const { deps, languages } = depsWith({ member: 'zh-CN' })
    await setInterfaceLanguage(deps, 'member', { language: null })
    expect(languages.has('member')).toBe(false)
    expect(await getInterfaceLanguage(deps, 'member')).toEqual({ language: null })
  })
})
