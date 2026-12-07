import { MUSIC_ID_SOURCES, type MusicIdSource, type MusicIdType } from './types/metadata'

const ID_PATTERNS: Record<MusicIdSource, RegExp> = {
  deezer: /^[1-9][0-9]{0,19}$/,
  applemusic: /^[1-9][0-9]{0,19}$/,
  spotify: /^[0-9A-Za-z]{22}$/,
}

export function isMusicSourceId(source: MusicIdSource, id: string): boolean {
  return ID_PATTERNS[source].test(id)
}

export function parseMusicSourceRef(value: string): { source: MusicIdSource; id: string } | null {
  const dash = value.indexOf('-')
  const source = value.slice(0, dash) as MusicIdSource
  const id = value.slice(dash + 1)
  if (dash < 0 || !MUSIC_ID_SOURCES.includes(source) || !isMusicSourceId(source, id)) return null
  return { source, id }
}

const SOURCE_PAGES: Record<MusicIdSource, Record<MusicIdType, string>> = {
  deezer: {
    track: 'https://www.deezer.com/track/',
    album: 'https://www.deezer.com/album/',
    artist: 'https://www.deezer.com/artist/',
  },
  spotify: {
    track: 'https://open.spotify.com/track/',
    album: 'https://open.spotify.com/album/',
    artist: 'https://open.spotify.com/artist/',
  },
  applemusic: {
    track: 'https://music.apple.com/song/',
    album: 'https://music.apple.com/album/',
    artist: 'https://music.apple.com/artist/',
  },
}

export function musicSourceUrl(source: MusicIdSource, type: MusicIdType, id: string): string {
  return `${SOURCE_PAGES[source][type]}${id}`
}
