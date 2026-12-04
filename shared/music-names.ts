const BRACKETED = /\s*[([（【][^)\]）】]*[)\]）】]/gu

/**
 * Names of albums and artists as two catalogues are compared: case, width, punctuation and an
 * edition in brackets ("(Remastered)", "[Deluxe]") do not count, and "&" reads as "and".
 */
export function musicNameKey(name: string): string {
  return name
    .normalize('NFKC')
    .toLowerCase()
    .replace(BRACKETED, '')
    .replaceAll('&', 'and')
    .replace(/[^\p{L}\p{N}]+/gu, '')
}

/** Whether two catalogue names name the same album or artist; an empty name matches nothing. */
export function sameMusicName(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  const key = musicNameKey(a)
  return key !== '' && key === musicNameKey(b)
}

/** A title to search another catalogue by: without what brackets add ("(with JENNIE)", "[Deluxe]"). */
export function musicSearchTitle(title: string): string {
  return title.replace(BRACKETED, '').trim() || title
}
