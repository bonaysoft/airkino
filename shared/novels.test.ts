import { describe, expect, it } from 'vitest'
import { getMediaKeyLibraryKind } from './media-key'
import {
  novelChapterUrl,
  novelKeyFromSlug,
  novelMediaKey,
  novelPath,
  novelPlatformUrl,
  parseNovelMediaKey,
} from './novels'

describe('novel addresses', () => {
  it('gives a novel one address on its origin platform, and finds nothing at any other [spec: novels/one-address]', () => {
    const key = novelMediaKey('qidian', '1010868264')
    expect(key).toBe('qidian:novel:1010868264')
    expect(novelPath(key)).toBe('/novels/qidian-1010868264')
    expect(novelKeyFromSlug('qidian-1010868264')).toBe(key)
    expect(parseNovelMediaKey(key)).toEqual({ platform: 'qidian', id: '1010868264' })
    expect(getMediaKeyLibraryKind(key)).toBe('novel')
    expect(novelKeyFromSlug('jjwxc-4472787')).toBe('jjwxc:novel:4472787')

    for (const slug of [
      'fanqie-1010868264',
      'qidian-',
      'qidian-abc',
      'qidian-0123',
      'Qidian-1010868264',
      'qidian:novel:1010868264',
      '1010868264',
      'qidian-1010868264-1',
    ]) {
      expect(novelKeyFromSlug(slug)).toBeNull()
    }
    for (const value of ['fanqie:novel:1', 'qidian:book:1', 'qidian:novel:x', 'qidian:novel:1:2']) {
      expect(parseNovelMediaKey(value)).toBeNull()
      expect(getMediaKeyLibraryKind(value)).toBeNull()
    }
    expect(() => novelPath('openlibrary:work:OL1W')).toThrow('Not a novel')
  })

  it("links a novel's chapters to where they are read on its platform [spec: novels/chapters-link-to-platform]", () => {
    expect(novelPlatformUrl('qidian', '1010868264')).toBe('https://www.qidian.com/book/1010868264/')
    expect(novelPlatformUrl('jjwxc', '4472787')).toBe('https://www.jjwxc.net/onebook.php?novelid=4472787')
    expect(novelChapterUrl('qidian', '1010868264', { id: '402733549', vip: false })).toBe(
      'https://www.qidian.com/chapter/1010868264/402733549/',
    )
    expect(novelChapterUrl('qidian', '1010868264', { id: '736925757', vip: true })).toBe(
      'https://www.qidian.com/chapter/1010868264/736925757/',
    )
    expect(novelChapterUrl('jjwxc', '4472787', { id: '1', vip: false })).toBe(
      'https://www.jjwxc.net/onebook.php?novelid=4472787&chapterid=1',
    )
    expect(novelChapterUrl('jjwxc', '4472787', { id: '141', vip: true })).toBe(
      'https://my.jjwxc.net/onebook_vip.php?novelid=4472787&chapterid=141',
    )
  })
})
