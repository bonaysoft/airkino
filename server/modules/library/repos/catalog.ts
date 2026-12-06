// The library's writes over airfin-core's catalog. MediaCatalog is the one way into the items and
// files, so what Jellyfin clients are shown (the items that hold a file) stays right.
import { jfLibraries, jfMediaFiles, jfMediaItems } from '@server/db/schema'
import { type ItemKey, MediaCatalog } from '@tftt/airfin-core'
import type { MediaInfo, MediaItemRow } from '@tftt/airfin-core/schema'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import type { CatalogKey } from '../domain/item-keys'
import type {
  CatalogNode,
  FileMediaInfo,
  FilePlacement,
  LibraryCatalog,
  LibraryCollection,
  LibraryFileRecord,
} from '../ports'
import { chunks, type Db, liveItem } from './jf'

/**
 * The four instance-wide libraries. Their files come from every storage, so each library's own
 * storage id names Airkino rather than one storage.
 */
export const LIBRARIES: Record<LibraryCollection, { id: string; name: string }> = {
  movies: { id: '6a1f0c2e9b7d4e3a8c5f1b0d2e4a6c81', name: '电影' },
  tvshows: { id: '3d8b5e1a7c9f4b2d6e0a8c1f5b3d7e92', name: '剧集' },
  music: { id: '8c2e4f6a1b3d4c5e9f7a0b2c4d6e8f13', name: '音乐' },
  books: { id: '5b7d9f1a3c5e4d6f8a0b2c4e6f8a1b24', name: '图书' },
}
const LIBRARY_STORAGE_ID = 'airkino'

export function createLibraryCatalog(db: Db): LibraryCatalog & { catalog: MediaCatalog } {
  const catalog = new MediaCatalog(db)
  let librariesReady: Promise<void> | null = null

  const ensureLibraries = () => {
    librariesReady ??= (async () => {
      const now = Date.now()
      await db
        .insert(jfLibraries)
        .values(
          (Object.keys(LIBRARIES) as LibraryCollection[]).map((collectionType) => ({
            ...LIBRARIES[collectionType],
            collectionType,
            storageId: LIBRARY_STORAGE_ID,
            createdAt: now,
            updatedAt: now,
          })),
        )
        .onConflictDoNothing()
    })().catch((error: unknown) => {
      librariesReady = null
      throw error
    })
    return librariesReady
  }

  const ensure = async (node: CatalogNode, libraryId: string, parent: MediaItemRow | null) => {
    const numbered = node.key.type === 'Season' || node.key.type === 'Episode'
    return catalog.findOrCreateItem(node.key as ItemKey, {
      card: node.card,
      libraryId,
      parentId: numbered ? undefined : parent?.id,
      indexNumber: node.indexNumber,
      parentIndexNumber: node.parentIndexNumber,
      externalIds: node.externalIds,
    })
  }

  /** The items of a placement, from the top down, with its siblings; the last one holds a file. */
  const place = async (placement: Omit<FilePlacement, 'mediaInfo'>): Promise<MediaItemRow[]> => {
    await ensureLibraries()
    const libraryId = LIBRARIES[placement.collection].id
    const placed: MediaItemRow[] = []
    for (const node of placement.items) placed.push(await ensure(node, libraryId, placed.at(-1) ?? null))
    if (placed.length === 0) throw new Error('A placement needs an item.')
    for (const sibling of placement.siblings ?? []) await ensure(sibling, libraryId, placed.at(-2) ?? null)
    return placed
  }

  const getFile = async (fileId: string): Promise<LibraryFileRecord | null> => {
    const [row] = await db
      .select({ file: jfMediaFiles, itemType: jfMediaItems.type })
      .from(jfMediaFiles)
      .innerJoin(jfMediaItems, eq(jfMediaItems.id, jfMediaFiles.itemId))
      .where(and(eq(jfMediaFiles.id, fileId), isNull(jfMediaFiles.deletedAt), liveItem))
      .limit(1)
    return row ? toFileRecord(row.file, row.itemType) : null
  }

  const isHeld = async (item: Pick<MediaItemRow, 'id'>): Promise<boolean> => {
    const [file] = await db
      .select({ id: jfMediaFiles.id })
      .from(jfMediaFiles)
      .where(and(eq(jfMediaFiles.itemId, item.id), isNull(jfMediaFiles.deletedAt)))
      .limit(1)
    if (file) return true
    const children = await db
      .select({ id: jfMediaItems.id })
      .from(jfMediaItems)
      .where(and(eq(jfMediaItems.parentId, item.id), liveItem))
    if (children.length === 0) return false
    for (const child of children) if (!(await isHeld(child))) return false
    return true
  }

  return {
    catalog,

    describe: async (placement) => (await place(placement)).map((item) => item.id),

    async file(placement, object) {
      const holder = (await place(placement)).at(-1) as MediaItemRow
      const row = await catalog.addFile(holder.id, {
        storageId: object.storageId,
        remoteId: object.key,
        path: object.path,
        name: object.name,
        size: object.sizeBytes,
        mediaInfo: placement.mediaInfo as MediaInfo | undefined,
      })
      return toFileRecord(row, holder.type)
    },

    async fileSubtitle(object) {
      await ensureLibraries()
      const [library] = await db.select().from(jfLibraries).where(eq(jfLibraries.id, LIBRARIES.movies.id))
      await catalog.upsertFile(library, {
        storageId: object.storageId,
        remoteId: object.key,
        path: object.path,
        name: object.name,
        size: object.sizeBytes,
      })
    },

    async removeFile(fileId) {
      const file = await getFile(fileId)
      if (!file) return null
      await catalog.removeFile(file.storageId, { remoteId: file.key })
      return file
    },

    getFile,

    async filedPaths(storageId, paths) {
      const filed = new Set<string>()
      for (const chunk of chunks([...new Set(paths)])) {
        const rows = await db
          .select({ path: jfMediaFiles.remotePath })
          .from(jfMediaFiles)
          .where(and(eq(jfMediaFiles.storageId, storageId), inArray(jfMediaFiles.remotePath, chunk)))
        for (const row of rows) filed.add(row.path)
      }
      return filed
    },

    async holds(keys) {
      const held: boolean[] = []
      for (const key of keys) {
        const item = await catalog.findItem(key as ItemKey)
        held.push(item ? await isHeld(item) : false)
      }
      return held
    },

    async knows(key) {
      return (await catalog.findItem(key as ItemKey)) !== null
    },

    async find(key) {
      return (await catalog.findItem(key as ItemKey))?.id ?? null
    },

    async refreshCard(key: CatalogKey, card) {
      const item = await catalog.findItem(key as ItemKey)
      if (!item) return false
      await catalog.refreshItem(item.id, card)
      return true
    },
  }
}

export function toFileRecord(row: typeof jfMediaFiles.$inferSelect, itemType: MediaItemRow['type']): LibraryFileRecord {
  return {
    id: row.id,
    itemId: row.itemId,
    itemType,
    storageId: row.storageId,
    key: row.remoteId,
    path: row.remotePath,
    name: row.fileName,
    sizeBytes: row.size,
    container: row.container,
    mediaInfo: (row.mediaInfo as FileMediaInfo | null) ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

/** An item's card fields as the readers use them. */
export function cardOf(item: Pick<MediaItemRow, 'details'>) {
  const details = item.details ?? {}
  return {
    originalTitle: details.originalTitle ?? null,
    overview: details.overview ?? null,
    genres: details.genres ?? [],
    creators: details.creators ?? [],
    posterPath: details.posterPath ?? null,
    backdropPath: details.backdropPath ?? null,
    stillPath: details.stillPath ?? null,
  }
}
