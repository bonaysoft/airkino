import { describe, expect, it } from 'vitest'
import { isMusicSourceId, musicSourceUrl, parseMusicSourceRef } from './music-source'

describe('music service addresses', () => {
  it('reads a service and its id from an address segment [spec: music/not-yet-in-musicbrainz]', () => {
    expect(parseMusicSourceRef('deezer-3135556')).toEqual({ source: 'deezer', id: '3135556' })
    expect(parseMusicSourceRef('spotify-6LgJvl0Xdtc73RJ1mmpotq')).toEqual({
      source: 'spotify',
      id: '6LgJvl0Xdtc73RJ1mmpotq',
    })
    expect(parseMusicSourceRef('applemusic-1440857781')).toEqual({ source: 'applemusic', id: '1440857781' })
    for (const value of ['deezer', 'deezer-', 'tidal-1', 'spotify-123', 'applemusic-abc', '1440857781'])
      expect(parseMusicSourceRef(value)).toBeNull()
    expect(isMusicSourceId('deezer', '0')).toBe(false)
  })

  it('links each item to its page on the service', () => {
    expect(musicSourceUrl('deezer', 'album', '302127')).toBe('https://www.deezer.com/album/302127')
    expect(musicSourceUrl('spotify', 'artist', '4Z8W4fKeB5YxbusRsdQVPb')).toBe(
      'https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb',
    )
    expect(musicSourceUrl('applemusic', 'track', '1440857781')).toBe('https://music.apple.com/song/1440857781')
  })
})
