/** A followed novel is checked for new chapters at most this often. */
export const NOVEL_CHECK_INTERVAL_MS = 60 * 60 * 1000

/**
 * How many chapters came after the one the last check saw newest. When that chapter is gone from
 * the list (the platform renumbered or withdrew it), the list's growth stands in; it never counts
 * a shrinking list as new.
 */
export function countNewChapters(
  seen: { lastChapterId: string | null; chapterCount: number },
  chapters: ReadonlyArray<{ id: string }>,
): number {
  const at = seen.lastChapterId === null ? -1 : chapters.findIndex((chapter) => chapter.id === seen.lastChapterId)
  if (at >= 0) return chapters.length - at - 1
  return Math.max(0, chapters.length - seen.chapterCount)
}
