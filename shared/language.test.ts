import { describe, expect, it } from 'vitest'
import { isChineseLanguage } from './language'

describe('isChineseLanguage', () => {
  it.each(['zh', 'zh-CN', 'zh-Hans', 'ZH-hant', ' zh-tw '])('reads %s as Chinese', (language) => {
    expect(isChineseLanguage(language)).toBe(true)
  })

  it.each(['en', 'en-US', 'ja', '', null, undefined])('reads %s as not Chinese', (language) => {
    expect(isChineseLanguage(language)).toBe(false)
  })
})
