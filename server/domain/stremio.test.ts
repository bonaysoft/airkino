import { describe, expect, it } from 'vitest'
import {
  parseStremioId,
  pickStreamFile,
  qualityLabel,
  releaseFitsTitle,
  releaseQuery,
  STREMIO_ADDON_ID,
  stremioManifest,
} from './stremio'

const film = { type: 'movie' as const, imdbId: 'tt1727587', season: null, episode: null }
const episode = { type: 'series' as const, imdbId: 'tt0944947', season: 1, episode: 2 }

describe('the Stremio addon rules', () => {
  it('declares streams for films and series by IMDb id', () => {
    expect(stremioManifest('1.0.0')).toMatchObject({
      id: STREMIO_ADDON_ID,
      version: '1.0.0',
      resources: ['stream'],
      types: ['movie', 'series'],
      idPrefixes: ['tt'],
      catalogs: [],
    })
  })

  it('reads film and episode ids and refuses anything else', () => {
    expect(parseStremioId('movie', 'tt1727587')).toEqual(film)
    expect(parseStremioId('series', 'tt0944947:1:2')).toEqual(episode)
    expect(parseStremioId('movie', 'tt0944947:1:2')).toBeNull()
    expect(parseStremioId('series', 'tt0944947')).toBeNull()
    expect(parseStremioId('channel', 'tt1')).toBeNull()
    expect(parseStremioId('movie', 'kitsu:1')).toBeNull()
  })

  it('searches a film by title and year and an episode by its number', () => {
    expect(releaseQuery('Sintel', '2010', film)).toBe('Sintel 2010')
    expect(releaseQuery('Sintel', null, film)).toBe('Sintel')
    expect(releaseQuery('Game of Thrones', '2011', episode)).toBe('Game of Thrones S01E02')
  })

  it('offers an episode only from that episode or a pack of its season', () => {
    expect(releaseFitsTitle('Sintel 2010 1080p', film)).toBe(true)
    expect(releaseFitsTitle('Game.of.Thrones.S01E02.1080p', episode)).toBe(true)
    expect(releaseFitsTitle('Game.of.Thrones.S01E03.1080p', episode)).toBe(false)
    expect(releaseFitsTitle('Game of Thrones Season 1 Complete', episode)).toBe(true)
    expect(releaseFitsTitle('Game of Thrones S02 Complete', episode)).toBe(false)
    expect(releaseFitsTitle('Game of Thrones Complete', episode)).toBe(false)
  })

  it('plays the largest video of a film and the named file of an episode', () => {
    const files = [
      { fileIdx: 0, path: 'Sintel/poster.jpg', sizeBytes: 900 },
      { fileIdx: 1, path: 'Sintel/Sintel.sample.mkv', sizeBytes: 800 },
      { fileIdx: 2, path: 'Sintel/Sintel.mkv', sizeBytes: 500 },
      { fileIdx: 3, path: 'Sintel/Extras.mp4', sizeBytes: 100 },
    ]
    expect(pickStreamFile(files, film)?.fileIdx).toBe(2)
    expect(pickStreamFile([files[0] as (typeof files)[number]], film)).toBeNull()

    const pack = [
      { fileIdx: 0, path: 'GoT S01/GoT.S01E01.mkv', sizeBytes: 500 },
      { fileIdx: 1, path: 'GoT S01/GoT.S01E02.mkv', sizeBytes: 400 },
    ]
    expect(pickStreamFile(pack, episode)?.fileIdx).toBe(1)
    expect(pickStreamFile(pack, { season: 1, episode: 9 })).toBeNull()
    const single = [{ fileIdx: 4, path: 'GoT.Episode.Two.mkv', sizeBytes: 400 }]
    expect(pickStreamFile(single, episode)?.fileIdx).toBe(4)
  })

  it('labels the quality briefly', () => {
    expect(qualityLabel({ resolution: '1080p', source: 'webdl' })).toBe('1080p WEB-DL')
    expect(qualityLabel({ resolution: '2160p', source: 'unknown' })).toBe('2160p')
    expect(qualityLabel({ resolution: 'other', source: 'unknown' })).toBe('Unknown quality')
  })
})
