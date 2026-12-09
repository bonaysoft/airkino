import { foldHanScript } from './han-script'

const BRACKETED = /\s*[([（【][^)\]）】]*[)\]）】]/gu

export function musicNameKey(name: string): string {
  return foldHanScript(name)
    .normalize('NFKC')
    .toLowerCase()
    .replace(BRACKETED, '')
    .replaceAll('&', 'and')
    .replace(/[^\p{L}\p{N}]+/gu, '')
}

export function sameMusicName(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  const key = musicNameKey(a)
  return key !== '' && key === musicNameKey(b)
}

export function musicSearchTitle(title: string): string {
  return title.replace(BRACKETED, '').trim() || title
}
