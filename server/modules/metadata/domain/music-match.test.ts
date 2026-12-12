import { describe, expect, it } from 'vitest'
import { matchSourceSong } from './music-match'

describe('matchSourceSong [spec: music/get/song-from-source]', () => {
  const recording = { title: '晴天', artists: ['周杰伦'], lengthMs: 269_000 }
  const offered = (title: string, overrides: Partial<{ artists: string[]; durationMs: number | null }> = {}) => ({
    id: title,
    title,
    artists: ['周杰伦'],
    durationMs: 269_400,
    ...overrides,
  })

  it('takes the first connector song with the same title, artist, length and version', () => {
    expect(
      matchSourceSong(recording, [
        offered('晴天 (Live)'),
        offered('晴天', { artists: ['翻唱歌手'] }),
        offered('晴天', { durationMs: 300_000 }),
        offered('晴天'),
      ])?.id,
    ).toBe('晴天')
  })

  it('accepts either Chinese writing for title and artist but still checks the credit', () => {
    const traditional = { ...recording, artists: ['周杰倫'] }
    expect(matchSourceSong(traditional, [offered('晴天')])?.id).toBe('晴天')
    expect(matchSourceSong(traditional, [offered('晴天', { artists: ['林俊杰'] })])).toBeNull()
    expect(matchSourceSong({ ...traditional, title: '聽媽媽的話' }, [offered('听妈妈的话')])?.id).toBe('听妈妈的话')
    expect(matchSourceSong(traditional, [offered('晴天', { artists: ['周杰伦', '周杰倫'] })])?.id).toBe('晴天')
  })

  it('takes a live recording only from a live song, and finds nothing when none fits', () => {
    expect(
      matchSourceSong({ ...recording, disambiguation: 'live' }, [offered('晴天'), offered('晴天 (Live)')])?.id,
    ).toBe('晴天 (Live)')
    expect(matchSourceSong(recording, [offered('雨天')])).toBeNull()
  })
})
