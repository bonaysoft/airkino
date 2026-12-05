import { describe, expect, it } from 'vitest'
import { bookAddress, bookKeyFromAddress, isBookMediaKey, toIsbn13 } from './book-address'

describe('book addresses', () => {
  it('name a book by its clean id, with no provider prefix [spec: books/clean-address]', () => {
    expect(bookKeyFromAddress('OL27448W')).toBe('openlibrary:work:OL27448W')
    expect(bookKeyFromAddress('9787536692930')).toBe('isbn:book:9787536692930')
    expect(bookKeyFromAddress('7536692935')).toBe('isbn:book:9787536692930')
    expect(bookKeyFromAddress('douban-1234567')).toBe('doubanbook:book:1234567')

    expect(bookAddress('openlibrary:work:OL27448W')).toBe('OL27448W')
    expect(bookAddress('isbn:book:9787536692930')).toBe('9787536692930')
    expect(bookAddress('doubanbook:book:1234567')).toBe('douban-1234567')
  })

  it('refuse anything else, old encoded addresses included', () => {
    for (const address of [
      'openlibrary:work:OL27448W',
      'openlibrary%3Awork%3AOL27448W',
      'OL27448M',
      '9787536692931',
      'douban-',
      'douban-abc',
      'tt0133093',
      '',
    ]) {
      expect(bookKeyFromAddress(address)).toBeNull()
    }
    expect(bookAddress('openlibrary:edition:OL1M')).toBeNull()
    expect(bookAddress('tmdb:movie:603')).toBeNull()
    expect(bookAddress('isbn:book:123')).toBeNull()
  })

  it('normalise ISBN-10 to ISBN-13 and check both digits', () => {
    expect(toIsbn13('0-14-032872-6')).toBe('9780140328721')
    expect(toIsbn13('080442957X')).toBe('9780804429573')
    expect(toIsbn13('0140328721')).toBeNull()
    expect(toIsbn13('978-7-5366-9293-0')).toBe('9787536692930')
  })

  it('know which media keys are books a member can save, request and hold', () => {
    expect(isBookMediaKey('openlibrary:work:OL27448W')).toBe(true)
    expect(isBookMediaKey('isbn:book:9787536692930')).toBe(true)
    expect(isBookMediaKey('doubanbook:book:1234567')).toBe(true)
    expect(isBookMediaKey('isbn:book:7536692935')).toBe(false)
    expect(isBookMediaKey('openlibrary:edition:OL1M')).toBe(false)
    expect(isBookMediaKey('musicbrainz:release-group:x')).toBe(false)
  })
})
