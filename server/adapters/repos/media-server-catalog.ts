import { createDefaultPluginRegistry, MediaCatalog, MemoryCache, TmdbClient } from '@bonaysoft/airfin-core'
import type { createDb } from '@server/db/client'
import { jfLibraries, jfMediaFiles, mediaFiles } from '@server/db/schema'
import type { MediaServerCatalog, SourceTarget } from '@server/usecases/ports'
import type { StorageScanCollectionType } from '@shared/types'
import { and, asc, eq, isNotNull, isNull, or } from 'drizzle-orm'
import { toMediaFileRecord } from './media-files'

type Db = ReturnType<typeof createDb>

/**
 * The two instance-wide Jellyfin libraries. Their files come from every storage, so the
 * library's own storage id names Airkino rather than one storage.
 */
const LIBRARIES: Record<StorageScanCollectionType, { id: string; name: string }> = {
  movies: { id: '6a1f0c2e9b7d4e3a8c5f1b0d2e4a6c81', name: '电影' },
  tvshows: { id: '3d8b5e1a7c9f4b2d6e0a8c1f5b3d7e92', name: '剧集' },
}
const LIBRARY_STORAGE_ID = 'airkino'

export function createMediaServerCatalog(db: Db): MediaServerCatalog {
  // TMDB answers are reused across the files of one request or queue message, such as the
  // episodes of a series.
  const cache = new MemoryCache()
  const plugins = createDefaultPluginRegistry({ cache })
  let librariesReady: Promise<void> | null = null

  const catalogFor = (source: SourceTarget) => {
    const tmdb = new TmdbClient({
      apiKey: source.auth?.apiKey,
      baseUrl: source.baseUrl,
      language: source.language,
      cache,
    })
    return { tmdb, catalog: new MediaCatalog(db, tmdb, plugins) }
  }

  const ensureLibraries = () => {
    librariesReady ??= (async () => {
      const now = new Date().toISOString()
      await db
        .insert(jfLibraries)
        .values(
          (Object.keys(LIBRARIES) as StorageScanCollectionType[]).map((collectionType) => ({
            id: LIBRARIES[collectionType].id,
            name: LIBRARIES[collectionType].name,
            collectionType,
            storageId: LIBRARY_STORAGE_ID,
            createdAt: now,
            updatedAt: now,
          })),
        )
        .onConflictDoNothing()
    })()
    return librariesReady
  }

  return {
    async addKnownFile(source, title, file) {
      await ensureLibraries()
      const { tmdb, catalog } = catalogFor(source)
      const known = {
        storageId: file.storageId,
        remoteId: file.key,
        path: file.path,
        name: file.name,
        size: file.sizeBytes,
      }
      if (title.kind === 'movie') {
        const metadata = await tmdb.getMovie(title.tmdbId)
        if (!metadata) throw new Error(`TMDB returned no movie ${title.tmdbId}.`)
        await catalog.ingestMovie({ libraryId: LIBRARIES.movies.id, tmdbId: title.tmdbId, metadata, file: known })
        return
      }
      const series = await tmdb.getSeries(title.tmdbId)
      if (!series) throw new Error(`TMDB returned no series ${title.tmdbId}.`)
      const episode = await tmdb.getEpisode(title.tmdbId, title.seasonNumber, title.episodeNumber)
      await catalog.ingestEpisode({
        libraryId: LIBRARIES.tvshows.id,
        series: { tmdbId: title.tmdbId, metadata: series },
        seasonNumber: title.seasonNumber,
        episodeNumber: title.episodeNumber,
        episode: episode ?? undefined,
        file: known,
      })
    },

    async addScannedFile(source, collectionType, file) {
      await ensureLibraries()
      const [library] = await db.select().from(jfLibraries).where(eq(jfLibraries.id, LIBRARIES[collectionType].id))
      return catalogFor(source).catalog.upsertFile(library, {
        storageId: file.storageId,
        remoteId: file.key,
        path: file.path,
        name: file.name,
        size: file.sizeBytes,
      })
    },

    async listUncataloguedFiles(limit) {
      const rows = await db
        .select({ file: mediaFiles })
        .from(mediaFiles)
        .leftJoin(
          jfMediaFiles,
          and(eq(jfMediaFiles.storageId, mediaFiles.storageId), eq(jfMediaFiles.remotePath, mediaFiles.objectKey)),
        )
        .where(
          and(
            isNull(mediaFiles.deletedAt),
            isNull(jfMediaFiles.id),
            or(
              eq(mediaFiles.mediaType, 'movie'),
              and(isNotNull(mediaFiles.seasonNumber), isNotNull(mediaFiles.episodeNumber)),
            ),
          ),
        )
        .orderBy(asc(mediaFiles.createdAt), asc(mediaFiles.id))
        .limit(limit)
      return rows.map((row) => toMediaFileRecord(row.file))
    },
  }
}
