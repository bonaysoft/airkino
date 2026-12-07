import type { FilePlacement } from '../../ports'
import type { FileSource, LibraryKind, LibraryKindDeps } from './kind'

export { type BookLibraryKind, bookCard, createBookLibraryKind, downloadBookFormat } from './book'
export type { FileSource, ItemOfOptions, LibraryKind, LibraryKindDeps, LibraryKindReads } from './kind'
export {
  type CatalogAlbum,
  completeAlbumCover,
  createMusicLibraryKind,
  isAlbumKey,
  type MusicLibraryKind,
} from './music'
export { describeNewSeries, describeSeason, seasonKey, videoLibraryKind } from './video'

export function kindOfDownload<K extends LibraryKind>(
  kinds: readonly K[],
  download: { mediaKey: string; category?: string | null },
): K | null {
  return kinds.find((kind) => kind.owns(download)) ?? null
}

export function kindOfItem<K extends LibraryKind>(kinds: readonly K[], mediaKey: string): K | null {
  return kinds.find((kind) => kind.itemKey(mediaKey) !== null) ?? null
}

export async function locateFile(
  kinds: readonly LibraryKind[],
  deps: LibraryKindDeps,
  source: FileSource,
): Promise<FilePlacement | null> {
  if (source.from === 'download') return (await kindOfDownload(kinds, source.file)?.locate(deps, source)) ?? null
  for (const kind of kinds) {
    const placement = await kind.locate(deps, source)
    if (placement) return placement
  }
  return null
}
