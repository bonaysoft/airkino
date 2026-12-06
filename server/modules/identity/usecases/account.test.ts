import { describe, expect, it } from 'vitest'
import { createMemoryUserSettings } from '../testing'
import { getInterfaceLanguage, setInterfaceLanguage } from './account'

const NOW = 1_700_000_000_000

async function depsWith(initial: Record<string, 'zh-CN' | 'en-US'> = {}) {
  const userSettings = createMemoryUserSettings()
  for (const [userId, language] of Object.entries(initial)) {
    await userSettings.set(userId, 'interface_language', language, NOW)
  }
  return { deps: { userSettings }, userSettings }
}

describe('interface language', () => {
  it('is null until a member chooses, and each member keeps their own', async () => {
    const { deps } = await depsWith({ other: 'en-US' })
    expect(await getInterfaceLanguage(deps, 'member')).toEqual({ language: null })
    expect(await setInterfaceLanguage(deps, 'member', { language: 'zh-CN' })).toEqual({ language: 'zh-CN' })
    expect(await getInterfaceLanguage(deps, 'member')).toEqual({ language: 'zh-CN' })
    expect(await getInterfaceLanguage(deps, 'other')).toEqual({ language: 'en-US' })
  })

  it('clears the choice so the browser decides again', async () => {
    const { deps, userSettings } = await depsWith({ member: 'zh-CN' })
    await setInterfaceLanguage(deps, 'member', { language: null })
    expect((await userSettings.list('interface_language')).size).toBe(0)
    expect(await getInterfaceLanguage(deps, 'member')).toEqual({ language: null })
  })
})
