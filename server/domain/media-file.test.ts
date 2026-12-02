import { describe, expect, it } from 'vitest'
import { type ArchivedFile, placeArchivedFile, placeMatchedFile, readAbsoluteEpisode, readEpisode } from './media-file'

function file(overrides: Partial<ArchivedFile>): ArchivedFile {
  return {
    downloadId: 'download-1',
    mediaKey: 'tmdb:movie:550',
    releaseTitle: 'Fight.Club.1999.1080p.BluRay.x264',
    infoHash: null,
    storageId: 'storage-1',
    objectKey: 'library/download-1/Fight Club (1999).mkv',
    fileName: 'Fight Club (1999).mkv',
    contentType: 'video/x-matroska',
    sizeBytes: 10,
    fileIdx: null,
    ...overrides,
  }
}

describe('readAbsoluteEpisode', () => {
  it('reads the number an anime release counts from the start of the series', () => {
    expect(readAbsoluteEpisode('[SubsPlease] One Piece - 1100 (1080p) [A1B2C3D4].mkv')).toBe(1100)
    expect(readAbsoluteEpisode('[Erai-raws] Frieren - 07v2 [1080p].mkv')).toBe(7)
    expect(readAbsoluteEpisode('Spy x Family - 25.mp4')).toBe(25)
    expect(readAbsoluteEpisode('Bocchi_the_Rock_EP12_1080p.mkv')).toBe(12)
    expect(readAbsoluteEpisode('葬送的芙莉莲 第28话.mkv')).toBe(28)
  })

  it('reads none from a name without one', () => {
    expect(readAbsoluteEpisode('Show - 1080p.mkv')).toBeNull()
    expect(readAbsoluteEpisode('Fight Club (1999).mkv')).toBeNull()
    expect(readAbsoluteEpisode('Title - 00.mkv')).toBeNull()
    expect(readAbsoluteEpisode('Movie.x265.HEVC.mkv')).toBeNull()
  })
})

describe('placeArchivedFile', () => {
  it('places a film by its TMDB id, with quality from the release and file names', () => {
    expect(placeArchivedFile(file({}))).toEqual({
      tmdbId: 550,
      mediaType: 'movie',
      seasonNumber: null,
      episodeNumber: null,
      quality: { resolution: '1080p', source: 'bluray' },
    })
  })

  it('places each episode of a season pack by the season and episode its file names', () => {
    const pack = { mediaKey: 'tmdb:tv:1399', releaseTitle: 'Game.of.Thrones.S01.2160p.WEB-DL', contentType: null }
    expect(placeArchivedFile(file({ ...pack, fileName: 'Game of Thrones - S01E02 - The Kingsroad.mkv' }))).toEqual({
      tmdbId: 1399,
      mediaType: 'series',
      seasonNumber: 1,
      episodeNumber: 2,
      quality: { resolution: '2160p', source: 'webdl' },
    })
  })

  it('keeps the season of a single-season release when the file names no episode', () => {
    const placement = placeArchivedFile(
      file({
        mediaKey: 'tmdb:tv:1399',
        releaseTitle: 'Show S03 720p HDTV',
        fileName: 'Special.mp4',
        contentType: null,
      }),
    )
    expect(placement).toMatchObject({ seasonNumber: 3, episodeNumber: null, quality: { resolution: '720p' } })
    expect(
      placeArchivedFile(file({ mediaKey: 'tmdb:tv:1399', releaseTitle: 'Show S01-S02', fileName: 'Special.mp4' })),
    ).toMatchObject({ seasonNumber: null, episodeNumber: null })
  })

  it('leaves out files that are not videos and downloads that are not TMDB titles', () => {
    expect(placeArchivedFile(file({ fileName: 'Fight Club.srt', contentType: 'application/x-subrip' }))).toBeNull()
    expect(placeArchivedFile(file({ mediaKey: 'musicbrainz:recording:abc' }))).toBeNull()
    expect(placeArchivedFile(file({ fileName: 'Fight Club.m2ts', contentType: null }))).not.toBeNull()
  })
})

describe('readEpisode', () => {
  it.each([
    ['Show - S01E02.mkv', { seasonNumber: 1, episodeNumber: 2 }],
    ['show.s10.e105.mkv', { seasonNumber: 10, episodeNumber: 105 }],
    ['Show 2x07 Title.mp4', { seasonNumber: 2, episodeNumber: 7 }],
    ['Movie 1920x1080.mkv', null],
    ['Show Season 1.mkv', null],
  ])('reads %s', (fileName, expected) => {
    expect(readEpisode(fileName)).toEqual(expected)
  })
})

describe('placeMatchedFile', () => {
  it('places a hand-matched film or episode with the quality its name gives', () => {
    expect(placeMatchedFile('Zone.of.Interest.2023.2160p.WEB-DL.mkv', { kind: 'movie', tmdbId: 467244 })).toEqual({
      tmdbId: 467244,
      mediaType: 'movie',
      seasonNumber: null,
      episodeNumber: null,
      quality: { resolution: '2160p', source: 'webdl' },
    })
    expect(
      placeMatchedFile('S01E03.1080p.mkv', { kind: 'tv', tmdbId: 95396, seasonNumber: 1, episodeNumber: 3 }),
    ).toMatchObject({ tmdbId: 95396, mediaType: 'series', seasonNumber: 1, episodeNumber: 3 })
  })
})
