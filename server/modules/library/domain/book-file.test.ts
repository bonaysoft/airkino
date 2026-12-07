import { describe, expect, it } from 'vitest'
import {
  compareParts,
  isAudiobookFile,
  isEbookFile,
  placeBookFile,
  readBookGuess,
  readIsbn,
  readPartNumber,
  readPartTitle,
  scannedBookFormat,
} from './book-file'

describe('book files', () => {
  it('keeps only ebook files for an ebook request and audio for an audiobook one [spec: books/two-formats]', () => {
    expect(placeBookFile('Liu/The Three-Body Problem.EPUB', 'ebook')).toEqual({
      format: 'ebook',
      fileFormat: 'epub',
      partNumber: null,
      title: 'The Three-Body Problem',
    })
    expect(placeBookFile('Liu/book.pdf', 'ebook')?.fileFormat).toBe('pdf')
    expect(placeBookFile('Liu/book.fbz', 'ebook')?.fileFormat).toBe('fbz')
    expect(placeBookFile('Liu/01 - Chapter.mp3', 'ebook')).toBeNull()
    expect(placeBookFile('Liu/cover.jpg', 'audiobook')).toBeNull()
    expect(placeBookFile('Liu/book.epub', 'audiobook')).toBeNull()
    expect(placeBookFile('Liu/The Three-Body Problem.m4b', 'audiobook')).toEqual({
      format: 'audiobook',
      fileFormat: 'm4b',
      partNumber: null,
      title: 'The Three-Body Problem',
    })
  })

  it('reads the order and chapter name of an audio part', () => {
    expect(readPartNumber('TBP/03 - Red Coast.mp3')).toBe(3)
    expect(readPartNumber('TBP/CD2/01 - Red Coast.mp3')).toBe(2001)
    expect(readPartNumber('三体/第12章 红岸之一.mp3')).toBe(12)
    expect(readPartNumber('TBP/Chapter 7.mp3')).toBe(7)
    expect(readPartNumber('TBP/Prologue.mp3')).toBeNull()
    expect(readPartTitle('03 - Red Coast.mp3')).toBe('Red Coast')
    expect(readPartTitle('第12章 红岸之一.mp3')).toBe('第12章 红岸之一')
    expect(placeBookFile('TBP/02. Three Body.mp3', 'audiobook')).toMatchObject({ partNumber: 2, title: 'Three Body' })
  })

  it('orders parts by number, then by path', () => {
    const parts = [
      { partNumber: 10, objectKey: 'b/10.mp3' },
      { partNumber: null, objectKey: 'b/Part 2.mp3' },
      { partNumber: 2, objectKey: 'b/02.mp3' },
      { partNumber: null, objectKey: 'b/Part 10.mp3' },
    ]
    expect([...parts].sort(compareParts).map((part) => part.objectKey)).toEqual([
      'b/02.mp3',
      'b/10.mp3',
      'b/Part 2.mp3',
      'b/Part 10.mp3',
    ])
  })
})

describe('scanned books', () => {
  it('reads an ebook from its file name and an audiobook from its folder [spec: library/scan-music-and-books]', () => {
    expect(readBookGuess('Books/The Three-Body Problem - Liu Cixin (2008).epub', 'Books')).toEqual({
      title: 'The Three-Body Problem',
      creator: 'Liu Cixin',
      year: 2008,
      seasonNumber: null,
      episodeNumber: null,
    })
    expect(readBookGuess('Books/Dune [z-lib.org].pdf', 'Books')).toMatchObject({ title: 'Dune', creator: null })
    expect(readBookGuess('Books/9780441013593 Dune.epub', 'Books')).toMatchObject({ title: 'Dune' })
    expect(readBookGuess('Audiobooks/Frank Herbert/Dune/03 - Chapter 3.mp3', 'Audiobooks')).toMatchObject({
      title: 'Dune',
      creator: 'Frank Herbert',
    })
    expect(readBookGuess('Audiobooks/Dune - Frank Herbert/03.m4b', 'Audiobooks')).toMatchObject({
      title: 'Dune',
      creator: 'Frank Herbert',
    })
    expect(readBookGuess('Airtrove/Audiobooks/Frank Herbert/Dune/03 - Chapter 3.mp3', 'Airtrove')).toMatchObject({
      title: 'Dune',
      creator: 'Frank Herbert',
    })
    expect(readBookGuess('Airtrove/Audiobooks/Dune/03.m4b', 'Airtrove')).toMatchObject({
      title: 'Dune',
      creator: null,
    })
    expect(readBookGuess('Airtrove/Books/Dune - Frank Herbert.m4b', 'Airtrove')).toMatchObject({
      title: 'Dune',
      creator: 'Frank Herbert',
    })
  })

  it('shelves ebooks by extension and audiobooks by m4b or audiobook folder', () => {
    expect(scannedBookFormat('Books/Dune.EPUB')).toBe('ebook')
    expect(scannedBookFormat('Books/Dune/01.mp3')).toBe('audiobook')
    expect(scannedBookFormat('Books/cover.jpg')).toBeNull()
    expect(isEbookFile('Airtrove/Books/Dune.EPUB')).toBe(true)
    expect(isEbookFile('Airtrove/Books/Dune.m4b')).toBe(false)
    expect(isAudiobookFile('Airtrove/Dune.m4b', 'Airtrove')).toBe(true)
    expect(isAudiobookFile('Airtrove/Audiobooks/Frank Herbert/Dune/01.mp3', 'Airtrove')).toBe(true)
    expect(isAudiobookFile('Airtrove/有声书/Dune/01.mp3', 'Airtrove')).toBe(true)
    expect(isAudiobookFile('Airtrove/Music/Radiohead/OK Computer/01.mp3', 'Airtrove')).toBe(false)
    expect(isAudiobookFile('Airtrove/Audiobooks/Frank Herbert/Dune/cover.jpg', 'Airtrove')).toBe(false)
  })

  it('finds a valid ISBN-13, or an ISBN-10 turned into one, and nothing else', () => {
    expect(readIsbn('Books/Dune 978-0-441-01359-3.epub')).toBe('9780441013593')
    expect(readIsbn('Books/Dune ISBN 0441013597.epub')).toBe('9780441013593')
    expect(readIsbn('Books/Dune 9780441013590.epub')).toBeNull()
    expect(readIsbn('Books/Dune 2008.epub')).toBeNull()
  })
})
