import { describe, expect, it } from 'vitest'
import { countNewChapters } from './novel-follows'

const chapters = (...ids: string[]) => ids.map((id) => ({ id }))

describe('new chapters of a followed novel', () => {
  it('counts the chapters after the newest one the last check saw', () => {
    expect(countNewChapters({ lastChapterId: 'b', chapterCount: 2 }, chapters('a', 'b', 'c', 'd'))).toBe(2)
    expect(countNewChapters({ lastChapterId: 'd', chapterCount: 4 }, chapters('a', 'b', 'c', 'd'))).toBe(0)
  })

  it("falls back on the list's growth when that chapter is gone, and never counts a shrinking list", () => {
    expect(countNewChapters({ lastChapterId: 'x', chapterCount: 2 }, chapters('a', 'b', 'c'))).toBe(1)
    expect(countNewChapters({ lastChapterId: null, chapterCount: 0 }, chapters('a', 'b'))).toBe(2)
    expect(countNewChapters({ lastChapterId: 'x', chapterCount: 5 }, chapters('a', 'b'))).toBe(0)
  })
})
