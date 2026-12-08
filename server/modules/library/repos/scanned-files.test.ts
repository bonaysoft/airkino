import { describe, expect, it } from 'vitest'
import { scannedFiles } from './scanned-files'

describe('scannedFiles with custom storage directories', () => {
  it('classifies audio files under a custom audiobook folder as books and music folder as music', () => {
    const directories = { music: 'Tunes', audiobook: 'Spoken/Audio' }
    expect(scannedFiles.classify('vault/Spoken/Audio/Author/Book (2020)/01.mp3', 'vault', directories)).toBe('books')
    expect(scannedFiles.classify('vault/Tunes/Artist/Album (2021)/01.mp3', 'vault', directories)).toBe('music')
  })

  it('strips custom multi-segment video and book directories when reading guesses', () => {
    const directories = {
      movie: 'Video/Cinema',
      tv: 'Video/Cinema',
      ebook: 'Library/Reading',
      audiobook: 'Library/Listening',
      music: 'Audio/Tracks',
    }
    expect(
      scannedFiles.read('movies', 'root/Video/Cinema/Sintel (2010)/Sintel (2010).mkv', 'root', directories),
    ).toMatchObject({
      title: 'Sintel',
      year: 2010,
    })
    expect(
      scannedFiles.read('books', 'root/Library/Listening/Frank Herbert/Dune (1965)/01.mp3', 'root', directories),
    ).toMatchObject({
      title: 'Dune',
      creator: 'Frank Herbert',
      year: 1965,
    })
    expect(
      scannedFiles.read('music', 'root/Audio/Tracks/Daft Punk/Discovery (2001)/01.flac', 'root', directories),
    ).toMatchObject({
      title: 'Discovery',
      creator: 'Daft Punk',
      year: 2001,
    })
  })
})
