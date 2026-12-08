import { describe, expect, it } from 'vitest'
import {
  buildMusicDownloadFilename,
  buildMusicDownloadSubdirectory,
  DEFAULT_STORAGE_DIRECTORIES,
  getDownloadResourceDirectory,
  hasConflictingAudioDirectories,
  isValidDownloadSubdirectory,
  normalizeDownloadCategory,
  normalizeStorageDirectory,
  parseDownloadCategory,
  parseDownloadResourceType,
  resolveStorageDirectories,
  sanitizeDownloadPathComponent,
} from './download-metadata'

describe('download metadata', () => {
  it('reads categories written under the former zme: prefix as the current media: ones', () => {
    expect(normalizeDownloadCategory('zme:movie')).toBe('media:movie')
    expect(normalizeDownloadCategory('media:music')).toBe('media:music')
    expect(parseDownloadCategory('zme:series')).toBe('tv')
    expect(parseDownloadCategory('media:series')).toBe('tv')
    expect(parseDownloadCategory('movie')).toBeNull()
    expect(parseDownloadResourceType('zme:book:ebook')).toBe('ebook')
    expect(getDownloadResourceDirectory('zme:music')).toBe('Music')
    expect(getDownloadResourceDirectory('media:music')).toBe('Music')
  })

  it('builds an artist and album hierarchy for music downloads', () => {
    expect(
      buildMusicDownloadSubdirectory({
        title: 'Track',
        artists: ['Track Artist'],
        release: {
          title: 'Album',
          artists: ['Album Artist'],
          releaseDate: '2024-03-02',
          discNumber: 1,
          trackNumber: 3,
        },
      }),
    ).toBe('Album Artist/Album (2024)')
  })

  it('falls back when music metadata is missing', () => {
    expect(
      buildMusicDownloadSubdirectory({
        title: 'Track',
        artists: [],
        release: null,
      }),
    ).toBe('Unknown Artist/Unknown Release')
  })

  it('sanitizes filesystem-sensitive path components', () => {
    expect(
      buildMusicDownloadSubdirectory({
        title: 'Track',
        artists: ['Guest'],
        release: {
          title: 'Hits: Vol. 1. ',
          artists: ['AC/DC'],
          releaseDate: null,
          discNumber: 1,
          trackNumber: 1,
        },
      }),
    ).toBe('AC_DC/Hits_ Vol. 1')
    expect(sanitizeDownloadPathComponent('... ', 'Unknown', 120)).toBe('Unknown')
  })

  it('builds disc and track filenames and preserves compilation artists', () => {
    expect(
      buildMusicDownloadFilename(
        {
          title: 'Track: One',
          artists: ['Track Artist'],
          release: {
            title: 'Compilation',
            artists: ['Various Artists'],
            releaseDate: '2023',
            discNumber: 2,
            trackNumber: 7,
          },
        },
        'FLAC',
      ),
    ).toBe('02-07 Track Artist - Track_ One.flac')
  })

  it('only accepts safe relative subdirectories', () => {
    expect(isValidDownloadSubdirectory('Artist/Album')).toBe(true)
    expect(isValidDownloadSubdirectory('/Artist/Album')).toBe(false)
    expect(isValidDownloadSubdirectory('Artist/../Album')).toBe(false)
    expect(isValidDownloadSubdirectory('Artist\\Album')).toBe(false)
    expect(isValidDownloadSubdirectory('Artist//Album')).toBe(false)
  })

  it('normalizes and validates custom storage directories', () => {
    expect(resolveStorageDirectories()).toEqual(DEFAULT_STORAGE_DIRECTORIES)
    expect(resolveStorageDirectories({ movie: 'Cinema', tv: 'Shows' })).toMatchObject({
      movie: 'Cinema',
      tv: 'Shows',
      music: 'Music',
    })
    expect(getDownloadResourceDirectory('media:movie', { movie: 'Video/Movies' })).toBe('Video/Movies')
    expect(normalizeStorageDirectory('  /Video/Movies/  ')).toBe('Video/Movies')
    expect(normalizeStorageDirectory('   ')).toBe('')
    expect(normalizeStorageDirectory('bad/../path')).toBeNull()
    expect(hasConflictingAudioDirectories({ music: 'Audio', audiobook: 'audio' })).toBe(true)
    expect(hasConflictingAudioDirectories({ music: 'Audiobooks' })).toBe(true)
    expect(hasConflictingAudioDirectories({ music: 'Music', audiobook: 'Books/Audio' })).toBe(false)
  })
})
