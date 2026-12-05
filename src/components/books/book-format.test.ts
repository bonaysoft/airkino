import { describe, expect, it } from 'vitest'
import { bookPath, readerPath } from './book-format'

describe('book links', () => {
  it('lead to the clean address, never an encoded media key [spec: books/clean-address]', () => {
    expect(bookPath('openlibrary:work:OL27448W')).toBe('/books/OL27448W')
    expect(bookPath('openlibrary:work:OL27448W', 'audiobook')).toBe('/books/OL27448W?f=audio')
    expect(bookPath('isbn:book:9787309188189')).toBe('/books/9787309188189')
    expect(bookPath('doubanbook:book:1234567')).toBe('/books/douban-1234567')
    expect(readerPath('isbn:book:9787309188189', 'f1')).toBe('/books/9787309188189/read?file=f1')
    expect(bookPath('openlibrary:edition:OL1M')).toBe('/books')
  })
})
