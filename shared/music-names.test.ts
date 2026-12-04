import { describe, expect, it } from 'vitest'
import { musicNameKey, musicSearchTitle, sameMusicName } from './music-names'

describe('music names', () => {
  it('ignores case, width, punctuation, an edition in brackets, and reads & as and', () => {
    expect(sameMusicName('OK Computer (Remastered)', 'ok computer')).toBe(true)
    expect(sameMusicName('Simon & Garfunkel', 'Simon and Garfunkel')).toBe(true)
    expect(sameMusicName('Ｂｊöｒｋ', 'björk')).toBe(true)
    expect(sameMusicName('范特西【数字版】', '范特西')).toBe(true)
    expect(musicNameKey('D‐DAY')).toBe('dday')
  })

  it('tells different names apart and matches nothing to an empty name', () => {
    expect(sameMusicName('OK Computer OKNOTOK 1997 2017', 'OK Computer')).toBe(false)
    expect(sameMusicName('Kid A', 'Kid A Mnesia')).toBe(false)
    expect(sameMusicName('', '')).toBe(false)
    expect(sameMusicName('(Live)', '[Live]')).toBe(false)
    expect(sameMusicName(null, 'Radiohead')).toBe(false)
  })

  it('searches by a title without its bracketed additions', () => {
    expect(musicSearchTitle('Dracula (with JENNIE)')).toBe('Dracula')
    expect(musicSearchTitle('Kid A [Deluxe]')).toBe('Kid A')
    expect(musicSearchTitle('(What’s the Story)')).toBe('(What’s the Story)')
  })
})
