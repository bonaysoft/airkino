import { describe, expect, it } from 'vitest'
import {
  type AlbumTrack,
  audioFormat,
  isAudioFile,
  placeAudioFile,
  readAlbumGuess,
  readAudioResolution,
  readTrackPosition,
  readTrackTitle,
} from './music-file'

const okComputer: AlbumTrack[] = [
  { discNumber: 1, trackNumber: 1, title: 'Airbag', recordingKey: 'musicbrainz:recording:a', durationMs: 284000 },
  {
    discNumber: 1,
    trackNumber: 2,
    title: 'Paranoid Android',
    recordingKey: 'musicbrainz:recording:b',
    durationMs: 383000,
  },
  {
    discNumber: 1,
    trackNumber: 3,
    title: 'Subterranean Homesick Alien',
    recordingKey: 'musicbrainz:recording:c',
    durationMs: 267000,
  },
]
const twoDiscs: AlbumTrack[] = [
  { discNumber: 1, trackNumber: 1, title: 'One', recordingKey: null, durationMs: null },
  { discNumber: 2, trackNumber: 1, title: 'Uno', recordingKey: null, durationMs: null },
]

describe('readTrackPosition', () => {
  it.each([
    ['02 - Paranoid Android.flac', { discNumber: null, trackNumber: 2 }],
    ['02. Paranoid Android.flac', { discNumber: null, trackNumber: 2 }],
    ['Track 07.mp3', { discNumber: null, trackNumber: 7 }],
    ['1-03 Subterranean.flac', { discNumber: 1, trackNumber: 3 }],
    ['CD2/04 Song.flac', { discNumber: 2, trackNumber: 4 }],
    ['Disc 1/04 Song.flac', { discNumber: 1, trackNumber: 4 }],
    ['Radiohead - 05 - Let Down.mp3', { discNumber: null, trackNumber: 5 }],
  ])('%s', (path, expected) => {
    expect(readTrackPosition(path)).toEqual(expected)
  })

  it('finds no number in a bare title', () => {
    expect(readTrackPosition('Airbag.flac')).toBeNull()
  })
})

describe('readTrackTitle', () => {
  it.each([
    ['02 - Paranoid Android.flac', 'Paranoid Android'],
    ['Music/Radiohead/OK Computer/01. Airbag.flac', 'Airbag'],
    ['1-03 Subterranean_Homesick_Alien.flac', 'Subterranean Homesick Alien'],
    ['Radiohead - 05 - Let Down.mp3', 'Let Down'],
    ['Airbag.flac', 'Airbag'],
  ])('%s', (path, expected) => {
    expect(readTrackTitle(path)).toBe(expected)
  })
})

describe('placeAudioFile [spec: music/get/album-filed]', () => {
  it('matches a file to its track by title, whatever its number', () => {
    expect(placeAudioFile('Music/Radiohead/OK Computer (1997)/09 - Paranoid Android.flac', okComputer)).toEqual({
      discNumber: 1,
      trackNumber: 2,
      title: 'Paranoid Android',
      recordingKey: 'musicbrainz:recording:b',
      durationMs: 383000,
      format: 'flac',
    })
  })

  it('places a named file by its title, never by the number in its name [spec: music/get/track-by-number-only]', () => {
    expect(placeAudioFile('03 - Subterranean Homesick Alien (Remastered).mp3', okComputer).recordingKey).toBe(
      'musicbrainz:recording:c',
    )
    expect(placeAudioFile('01 track one.flac', okComputer)).toMatchObject({
      trackNumber: 1,
      title: 'track one',
      recordingKey: null,
    })
    expect(placeAudioFile('CD2/01 Something.flac', twoDiscs)).toMatchObject({
      discNumber: 2,
      trackNumber: 1,
      title: 'Something',
      recordingKey: null,
    })
  })

  it('places a file named only by its number on that track', () => {
    expect(placeAudioFile('01.flac', twoDiscs).title).toBe('One')
    expect(placeAudioFile('Track 03.mp3', okComputer).title).toBe('Subterranean Homesick Alien')
  })

  it('keeps an unmatched file under its own name and number', () => {
    expect(placeAudioFile('12 - Hidden Track.ogg', okComputer)).toEqual({
      discNumber: 1,
      trackNumber: 12,
      title: 'Hidden Track',
      recordingKey: null,
      durationMs: null,
      format: 'ogg',
    })
    expect(placeAudioFile('Bonus.wav', [])).toMatchObject({ trackNumber: null, title: 'Bonus' })
  })
})

describe('audio files', () => {
  it('knows audio by extension or content type', () => {
    expect(isAudioFile('a.FLAC', null)).toBe(true)
    expect(isAudioFile('a.bin', 'audio/mpeg')).toBe(true)
    expect(isAudioFile('cover.jpg', 'image/jpeg')).toBe(false)
    expect(audioFormat('song.M4A')).toBe('m4a')
    expect(audioFormat('noext')).toBe('audio')
  })
})

describe('readAudioResolution', () => {
  it.each([
    ['Radiohead - OK Computer (1997) [FLAC 24bit-96kHz]', 24, 96000],
    ['Radiohead - OK Computer [16-44.1]', 16, 44100],
    ['OK Computer (2016 Remaster) 24 Bit / 192 kHz', 24, 192000],
    ['OK Computer [24-Bit 88.2kHz]', 24, 88200],
    ['OK Computer WEB FLAC 24bit', 24, null],
    ['OK Computer 48kHz', null, 48000],
    ['OK_Computer_16_bit_44.1_kHz', 16, 44100],
  ])('reads %s', (title, bitDepth, sampleRateHz) => {
    expect(readAudioResolution('flac', title)).toEqual({ bitDepth, sampleRateHz })
  })

  it('falls back to the folders and names nothing it cannot read', () => {
    expect(readAudioResolution('flac', null, 'Music/A/B [24-96]/01 x.flac')).toEqual({
      bitDepth: 24,
      sampleRateHz: 96000,
    })
    expect(
      readAudioResolution('flac', 'Radiohead - OK Computer (1997)', 'Music/Radiohead/OK Computer (1997)/02.flac'),
    ).toEqual({
      bitDepth: null,
      sampleRateHz: null,
    })
    expect(readAudioResolution('flac', 'Album 2016-48 Tour')).toEqual({ bitDepth: null, sampleRateHz: null })
    expect(readAudioResolution('mp3', 'Album [24-96]')).toEqual({ bitDepth: null, sampleRateHz: null })
  })
})

describe('readAlbumGuess', () => {
  it('reads the album from its folder and the artist from the folder above it [spec: library/scan-music-and-books]', () => {
    expect(readAlbumGuess('Music/Radiohead/OK Computer (1997) [FLAC 24-96]/01 Airbag.flac', 'Music')).toEqual({
      title: 'OK Computer',
      creator: 'Radiohead',
      year: 1997,
      seasonNumber: null,
      episodeNumber: null,
    })
    expect(readAlbumGuess('Music/Radiohead/OK Computer/CD2/01 Lucky.flac', 'Music')).toMatchObject({
      title: 'OK Computer',
      creator: 'Radiohead',
    })
    expect(readAlbumGuess('Music/Radiohead/1997 - OK Computer/01.flac', 'Music')).toMatchObject({
      title: 'OK Computer',
      year: 1997,
    })
  })

  it('splits "Artist - Album" and does not take the scanned folder as an artist', () => {
    expect(readAlbumGuess('Music/Radiohead - OK Computer (1997)/01 Airbag.flac', 'Music')).toMatchObject({
      title: 'OK Computer',
      creator: 'Radiohead',
      year: 1997,
    })
    expect(readAlbumGuess('Music/OK Computer/01 Airbag.flac', 'Music')).toMatchObject({
      title: 'OK Computer',
      creator: null,
    })
    expect(readAlbumGuess('Radiohead/Kid A - Deluxe/01.flac', '')).toMatchObject({
      title: 'Kid A - Deluxe',
      creator: 'Radiohead',
    })
    expect(readAlbumGuess('Music/loose.mp3', 'Music').title).toBe('')
  })

  it('strips a leading music shelf folder when scanning from a storage root', () => {
    expect(readAlbumGuess('Airtrove/Music/Radiohead/OK Computer (1997)/01 Airbag.flac', 'Airtrove')).toMatchObject({
      title: 'OK Computer',
      creator: 'Radiohead',
      year: 1997,
    })
    expect(readAlbumGuess('Airtrove/Music/Radiohead - OK Computer (1997)/01 Airbag.flac', 'Airtrove')).toMatchObject({
      title: 'OK Computer',
      creator: 'Radiohead',
      year: 1997,
    })
    expect(readAlbumGuess('Airtrove/Music/OK Computer/01 Airbag.flac', 'Airtrove')).toMatchObject({
      title: 'OK Computer',
      creator: null,
    })
    expect(readAlbumGuess('Airtrove/Music/loose.mp3', 'Airtrove').title).toBe('')
  })
})
