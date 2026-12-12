import type { CatalogName } from '@shared/types/metadata'

export function creditNames(credits: readonly { name: string; names?: CatalogName[] }[]): string[] {
  return [...new Set(credits.flatMap(({ name, names }) => [name, ...(names ?? []).map(({ value }) => value)]))]
}
