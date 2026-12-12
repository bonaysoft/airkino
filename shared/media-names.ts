import { normalizeMatchName } from '@tftt/airfin-core'

export function normalizeTitle(value: string): string {
  return value
    .normalize('NFKC')
    .split(/[^\p{L}\p{N}]+/gu)
    .map(normalizeMatchName)
    .filter(Boolean)
    .join(' ')
}
