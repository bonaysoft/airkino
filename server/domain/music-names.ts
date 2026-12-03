/**
 * Names of albums and artists as two catalogues are compared: case, width, punctuation and an
 * edition in brackets ("(Remastered)", "[Deluxe]") do not count, and "&" reads as "and".
 */
export function musicNameKey(name: string): string {
  return name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s*[([（【][^)\]）】]*[)\]）】]/gu, '')
    .replaceAll('&', 'and')
    .replace(/[^\p{L}\p{N}]+/gu, '')
}

/** Whether two catalogue names name the same album or artist; an empty name matches nothing. */
export function sameMusicName(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  const key = musicNameKey(a)
  return key !== '' && key === musicNameKey(b)
}
