import { describe, expect, it } from 'vitest'
import {
  bookFileNamesItsFolders,
  compareParts,
  isAudiobookFile,
  isEbookFile,
  placeBookFile,
  readPartNumber,
  readPartTitle,
  scannedBookFormat,
} from './book-file'

describe('book files', () => {
  it('keeps only ebook files for an ebook request and audio for an audiobook one [spec: books/two-formats]', () => {
    expect(placeBookFile('Liu Cixin/The Three-Body Problem (2008)/The Three-Body Problem.EPUB', 'ebook')).toEqual({
      format: 'ebook',
      fileFormat: 'epub',
      partNumber: null,
      title: 'The Three-Body Problem',
    })
    expect(placeBookFile('Liu Cixin/The Three-Body Problem (2008)/Three-Body.pdf', 'ebook')?.fileFormat).toBe('pdf')
    expect(placeBookFile('Liu Cixin/The Three-Body Problem (2008)/Three-Body.fbz', 'ebook')?.fileFormat).toBe('fbz')
    expect(placeBookFile('Liu/01 - Chapter.mp3', 'ebook')).toBeNull()
    expect(placeBookFile('Liu/cover.jpg', 'audiobook')).toBeNull()
    expect(placeBookFile('Liu/book.epub', 'audiobook')).toBeNull()
    expect(placeBookFile('Liu Cixin/The Three-Body Problem (2008)/The Three-Body Problem.m4b', 'audiobook')).toEqual({
      format: 'audiobook',
      fileFormat: 'm4b',
      partNumber: null,
      title: 'The Three-Body Problem',
    })
  })

  it('tells a downloaded file of the book from one that names another [spec: books/file-names-the-book]', () => {
    const shelf = 'Audiobooks/Jane Austen/Pride and Prejudice (1853)'
    expect(bookFileNamesItsFolders(`${shelf}/Austen, Jane -- Emma -- Disc 01 of 13.mp3`, 'audiobook')).toBe(false)
    expect(
      bookFileNamesItsFolders(`${shelf}/Austen, Jane -- Pride and Prejudice -- Disc 01 of 11.mp3`, 'audiobook'),
    ).toBe(true)
    expect(bookFileNamesItsFolders(`${shelf}/Disc 01 of 11.mp3`, 'audiobook')).toBe(true)
    expect(bookFileNamesItsFolders(`${shelf}/第12章 红岸之一.mp3`, 'audiobook')).toBe(true)
    expect(bookFileNamesItsFolders('Audiobooks/James Clear/Atomic Habits (2016)/Atomic Habits.mp3', 'audiobook')).toBe(
      true,
    )
    expect(
      bookFileNamesItsFolders(
        'Audiobooks/Walter Isaacson/Steve Jobs (2011)/Walter Isaacson - Steve Jobs (Audiobook, Unabridged).mp3',
        'audiobook',
      ),
    ).toBe(true)

    expect(bookFileNamesItsFolders('Ebooks/刘慈欣/三体/三體.epub', 'ebook')).toBe(true)
    const ebooks = 'Ebooks/余华/活着 (2012)'
    expect(bookFileNamesItsFolders(`${ebooks}/Dungeon Crawler Carl by Matt Dinniman.epub`, 'ebook')).toBe(false)
    expect(bookFileNamesItsFolders(`${ebooks}/活着.epub`, 'ebook')).toBe(true)
    expect(
      bookFileNamesItsFolders(
        'Ebooks/James Clear/Atomic Habits (2016)/Atomic Habits_ An Easy and Proven Way to Build Good Habits.epub',
        'ebook',
      ),
    ).toBe(true)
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
})
