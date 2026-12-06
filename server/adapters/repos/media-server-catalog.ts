import type { createDb } from '@server/db/client'
import {
  jfCustomLists,
  jfLibraries,
  jfMediaFiles,
  jfMediaItems,
  jfPlugins,
  mediaFiles,
  seriesAiringStatus,
} from '@server/db/schema'
import type { SourceTarget } from '@server/modules/metadata'
import type { MediaServerCatalog } from '@server/usecases/ports'
import type { StorageScanCollectionType } from '@shared/types'
import {
  classifyFile,
  createDefaultPluginRegistry,
  MediaCatalog,
  MemoryCache,
  parseVideoPath,
  TmdbClient,
} from '@tftt/airfin-core'
import { and, asc, eq, inArray, isNotNull, isNull, lt, max, or, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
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

/**
 * airfin-core's plugins that keep the collections: TMDB film series, and the smart collections
 * (Top rated, Recently added), which Airkino turns on by default.
 */
const COLLECTION_PLUGINS = ['tmdb-boxsets', 'smart-collections'] as const

export function createMediaServerCatalog(db: Db, fetchFn?: typeof fetch): MediaServerCatalog {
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
      fetchFn,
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

  /** The item a stored file plays as, with the TMDB id of its series for an episode. */
  const fileItem = async (storageId: string, key: string) => {
    const series = alias(jfMediaItems, 'series_item')
    const [row] = await db
      .select({
        id: jfMediaItems.id,
        seasonId: jfMediaItems.seasonId,
        seriesId: jfMediaItems.seriesId,
        tmdbId: sql<number | null>`coalesce(${series.tmdbId}, ${jfMediaItems.tmdbId})`,
      })
      .from(jfMediaFiles)
      .innerJoin(jfMediaItems, eq(jfMediaItems.id, jfMediaFiles.mediaItemId))
      .leftJoin(series, eq(series.id, jfMediaItems.seriesId))
      .where(and(eq(jfMediaFiles.storageId, storageId), eq(jfMediaFiles.remoteId, key)))
      .limit(1)
    return row ?? null
  }

  const deleteIfEmpty = async (id: string, children: ReturnType<typeof eq>) => {
    const [child] = await db.select({ id: jfMediaItems.id }).from(jfMediaItems).where(children).limit(1)
    if (!child) await db.delete(jfMediaItems).where(inArray(jfMediaItems.id, [id]))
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
        const movie = await catalog.ingestMovie({
          libraryId: LIBRARIES.movies.id,
          tmdbId: title.tmdbId,
          metadata,
          file: known,
        })
        // airfin-core's known-title ingest leaves out the film's TMDB series, which the
        // collection rebuild groups films by.
        const tmdbCollectionId = metadata.collection?.id ?? null
        if (tmdbCollectionId !== null && movie.tmdbCollectionId !== tmdbCollectionId) {
          await db.update(jfMediaItems).set({ tmdbCollectionId }).where(eq(jfMediaItems.id, movie.id))
        }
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
      const outcome = await catalogFor(source).catalog.upsertFile(library, {
        storageId: file.storageId,
        remoteId: file.key,
        path: file.path,
        name: file.name,
        size: file.sizeBytes,
      })
      if (outcome === 'ignored' || classifyFile(file.path) !== 'video') return { outcome, identified: true }
      const item = await fileItem(file.storageId, file.key)
      return { outcome, identified: item?.tmdbId != null }
    },

    readScannedFile(collectionType, path) {
      if (classifyFile(path) !== 'video') return null
      const parsed = parseVideoPath(path, collectionType)
      if (parsed.mediaType === 'movie') {
        return { title: parsed.title, year: parsed.year ?? null, seasonNumber: null, episodeNumber: null }
      }
      return {
        title: parsed.seriesTitle,
        year: parsed.seriesYear ?? null,
        seasonNumber: parsed.seasonNumber,
        episodeNumber: parsed.episodeNumber,
      }
    },

    async removeUnidentifiedFile(storageId, key) {
      const item = await fileItem(storageId, key)
      if (!item || item.tmdbId !== null) return
      // Deleting the placeholder item deletes its file; then its season and series once empty.
      await db.delete(jfMediaItems).where(eq(jfMediaItems.id, item.id))
      if (item.seasonId) await deleteIfEmpty(item.seasonId, eq(jfMediaItems.seasonId, item.seasonId))
      if (item.seriesId) await deleteIfEmpty(item.seriesId, eq(jfMediaItems.seriesId, item.seriesId))
    },

    async usage() {
      const series = alias(jfMediaItems, 'series_item')
      const tmdbId = sql<number | null>`coalesce(${series.tmdbId}, ${jfMediaItems.tmdbId})`
      const identified = sql<number>`(${tmdbId} is not null)`
      const [bytes, titles] = await Promise.all([
        db
          .select({
            storageId: jfMediaFiles.storageId,
            type: jfMediaItems.type,
            identified,
            bytes: sql<number>`coalesce(sum(${jfMediaFiles.size}), 0)`,
          })
          .from(jfMediaFiles)
          .innerJoin(jfMediaItems, eq(jfMediaItems.id, jfMediaFiles.mediaItemId))
          .leftJoin(series, eq(series.id, jfMediaItems.seriesId))
          .groupBy(jfMediaFiles.storageId, jfMediaItems.type, identified),
        db
          .select({
            type: jfMediaItems.type,
            items: sql<number>`count(distinct ${jfMediaItems.id})`,
            series: sql<number>`count(distinct ${series.id})`,
          })
          .from(jfMediaFiles)
          .innerJoin(jfMediaItems, eq(jfMediaItems.id, jfMediaFiles.mediaItemId))
          .leftJoin(series, eq(series.id, jfMediaItems.seriesId))
          .where(sql`${tmdbId} is not null`)
          .groupBy(jfMediaItems.type),
      ])
      const storages = new Map<string, { storageId: string; movie: number; series: number; unidentified: number }>()
      for (const row of bytes) {
        const entry = storages.get(row.storageId) ?? { storageId: row.storageId, movie: 0, series: 0, unidentified: 0 }
        const kind = !row.identified ? 'unidentified' : row.type === 'Episode' ? 'series' : 'movie'
        entry[kind] += Number(row.bytes)
        storages.set(row.storageId, entry)
      }
      const movies = titles.find((row) => row.type === 'Movie')
      const episodes = titles.find((row) => row.type === 'Episode')
      return {
        storages: [...storages.values()],
        library: {
          movies: Number(movies?.items ?? 0),
          series: Number(episodes?.series ?? 0),
          episodes: Number(episodes?.items ?? 0),
        },
      }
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

    async listStaleCataloguedFiles({ before, airingBefore }, limit) {
      const rows = await db
        .select({ file: mediaFiles })
        .from(mediaFiles)
        .innerJoin(
          jfMediaFiles,
          and(eq(jfMediaFiles.storageId, mediaFiles.storageId), eq(jfMediaFiles.remotePath, mediaFiles.objectKey)),
        )
        .innerJoin(jfMediaItems, eq(jfMediaItems.id, jfMediaFiles.mediaItemId))
        .leftJoin(
          seriesAiringStatus,
          and(eq(mediaFiles.mediaType, 'series'), eq(seriesAiringStatus.tmdbId, mediaFiles.tmdbId)),
        )
        .where(
          and(
            isNull(mediaFiles.deletedAt),
            or(
              lt(jfMediaItems.updatedAt, before),
              and(eq(seriesAiringStatus.airing, true), lt(jfMediaItems.updatedAt, airingBefore)),
            ),
          ),
        )
        .orderBy(asc(jfMediaItems.updatedAt), asc(mediaFiles.id))
        .limit(limit)
      return rows.map((row) => toMediaFileRecord(row.file))
    },

    async recordSeriesAiring(tmdbId, airing, checkedAt) {
      await db
        .insert(seriesAiringStatus)
        .values({ tmdbId, airing, checkedAt })
        .onConflictDoUpdate({ target: seriesAiringStatus.tmdbId, set: { airing, checkedAt } })
    },

    async reconcileCollections(source, options) {
      if (options.onlyWhenChanged) {
        // Smart collections are rewritten on every rebuild, so their newest stamp is the last one.
        const [catalog] = await db.select({ at: max(jfMediaItems.updatedAt) }).from(jfMediaItems)
        const [rebuilt] = await db
          .select({ at: max(jfCustomLists.updatedAt) })
          .from(jfCustomLists)
          .where(eq(jfCustomLists.source, 'smart'))
        if (!catalog?.at || (rebuilt?.at && rebuilt.at >= catalog.at)) return false
      }
      const tmdb = source
        ? new TmdbClient({
            apiKey: source.auth?.apiKey,
            baseUrl: source.baseUrl,
            language: source.language,
            cache,
            fetchFn,
          })
        : new TmdbClient({ cache })
      const turnedOff = new Set(
        (
          await db
            .select()
            .from(jfPlugins)
            .where(inArray(jfPlugins.pluginId, [...COLLECTION_PLUGINS]))
        )
          .filter((row) => row.isInstalled === false || row.isEnabled === false)
          .map((row) => row.pluginId),
      )
      for (const pluginId of COLLECTION_PLUGINS) {
        if (!turnedOff.has(pluginId)) await plugins.runPlugin(db, tmdb, pluginId)
      }
      return true
    },
  }
}
