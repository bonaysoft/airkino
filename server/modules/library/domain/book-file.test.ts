import { describe, expect, it } from 'vitest'
import { compareParts, placeBookFile, readPartNumber, readPartTitle } from './book-file'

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
