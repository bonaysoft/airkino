import type { createDb } from '@server/db/client'
import {
  fetchedSubtitles,
  jfMediaFiles,
  jfMediaItems,
  jfMediaSubtitles,
  mediaFiles,
  storages,
  subtitleSearches,
} from '@server/db/schema'
import { FETCHED_SUBTITLE_STORAGE_ID } from '@server/domain/subtitle-search'
import type {
  FetchedSubtitleRecord,
  FetchedSubtitlesRepo,
  SubtitleSearchState,
  SubtitleSearchTarget,
} from '@server/usecases/ports'
import { and, asc, count, desc, eq, gte, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm'
import { toMediaFileRecord } from './media-files'

type Db = ReturnType<typeof createDb>

const TICKS_PER_MS = 10_000

/** Live index entries on enabled storages: the videos the library has. */
const liveFile = and(isNull(mediaFiles.deletedAt), eq(storages.isEnabled, true), isNull(storages.deletedAt))

/** Fetched subtitles, and where the search for each indexed video's Chinese subtitle stands. */
export function createFetchedSubtitlesRepo(db: Db): FetchedSubtitlesRepo {
  const withoutContent = {
    id: fetchedSubtitles.id,
    mediaFileId: fetchedSubtitles.mediaFileId,
    language: fetchedSubtitles.language,
    bilingual: fetchedSubtitles.bilingual,
    origin: fetchedSubtitles.origin,
    sourceRef: fetchedSubtitles.sourceRef,
    releaseName: fetchedSubtitles.releaseName,
    format: fetchedSubtitles.format,
    syncScale: fetchedSubtitles.syncScale,
    syncOffsetMs: fetchedSubtitles.syncOffsetMs,
    createdAt: fetchedSubtitles.createdAt,
  }

  return {
    async listForFile(mediaFileId) {
      return db
        .select(withoutContent)
        .from(fetchedSubtitles)
        .where(eq(fetchedSubtitles.mediaFileId, mediaFileId))
        .orderBy(asc(fetchedSubtitles.createdAt))
    },

    async get(id) {
      const [row] = await db.select().from(fetchedSubtitles).where(eq(fetchedSubtitles.id, id)).limit(1)
      return row ?? null
    },

    async add(record: FetchedSubtitleRecord) {
      await db.insert(fetchedSubtitles).values(record)
    },

    async remove(ids) {
      if (ids.length === 0) return
      await db.batch([
        db
          .delete(jfMediaSubtitles)
          .where(
            and(
              eq(jfMediaSubtitles.storageId, FETCHED_SUBTITLE_STORAGE_ID),
              inArray(jfMediaSubtitles.remoteId, [...ids]),
            ),
          ),
        db.delete(fetchedSubtitles).where(inArray(fetchedSubtitles.id, [...ids])),
      ])
    },

    async countSince(since) {
      const rows = await db
        .select({ origin: fetchedSubtitles.origin, total: count() })
        .from(fetchedSubtitles)
        .where(gte(fetchedSubtitles.createdAt, since))
        .groupBy(fetchedSubtitles.origin)
      return Object.fromEntries(rows.map((row) => [row.origin, row.total]))
    },

    async linkToCatalogue(label, limit) {
      // Fetched subtitles whose video the catalog has, and which it does not list yet.
      const rows = await db
        .select({
          subtitle: withoutContent,
          jfFileId: jfMediaFiles.id,
          jfItemId: jfMediaFiles.mediaItemId,
          remotePath: jfMediaFiles.remotePath,
          fileName: jfMediaFiles.fileName,
        })
        .from(fetchedSubtitles)
        .innerJoin(mediaFiles, eq(mediaFiles.id, fetchedSubtitles.mediaFileId))
        .innerJoin(
          jfMediaFiles,
          and(eq(jfMediaFiles.storageId, mediaFiles.storageId), eq(jfMediaFiles.remotePath, mediaFiles.objectKey)),
        )
        .leftJoin(
          jfMediaSubtitles,
          and(
            eq(jfMediaSubtitles.storageId, FETCHED_SUBTITLE_STORAGE_ID),
            eq(jfMediaSubtitles.remoteId, fetchedSubtitles.id),
          ),
        )
        .where(isNull(jfMediaSubtitles.id))
        .limit(limit)
      if (rows.length === 0) return 0
      const now = new Date().toISOString()
      const [first, ...rest] = rows.map((row) => {
        const stem = row.fileName.replace(/\.[^.]+$/, '')
        const fileName = `${stem}.${row.subtitle.language}${row.subtitle.origin === 'machine' ? '.machine' : ''}.${row.subtitle.format}`
        const values = {
          id: row.subtitle.id,
          mediaItemId: row.jfItemId,
          mediaFileId: row.jfFileId,
          storageId: FETCHED_SUBTITLE_STORAGE_ID,
          remoteId: row.subtitle.id,
          remotePath: `${row.remotePath.replace(/[^/]*$/, '')}${fileName}`,
          fileName,
          language: row.subtitle.language === 'en' ? 'eng' : 'chi',
          displayTitle: label(row.subtitle),
          codec: row.subtitle.format,
          isDefault: row.subtitle.language !== 'en' && row.subtitle.origin !== 'machine',
          isForced: false,
          createdAt: now,
          updatedAt: now,
        }
        // A link left behind by an earlier catalog entry of the same video is moved to this one.
        return db
          .insert(jfMediaSubtitles)
          .values(values)
          .onConflictDoUpdate({
            target: jfMediaSubtitles.id,
            set: { mediaItemId: values.mediaItemId, mediaFileId: values.mediaFileId, updatedAt: now },
          })
      })
      await db.batch([first, ...rest])
      return rows.length
    },

    async listDue(now, limit) {
      const rows = await db
        .select({ file: mediaFiles, state: subtitleSearches })
        .from(mediaFiles)
        .innerJoin(storages, eq(storages.id, mediaFiles.storageId))
        .leftJoin(subtitleSearches, eq(subtitleSearches.mediaFileId, mediaFiles.id))
        .where(and(liveFile, or(isNull(subtitleSearches.mediaFileId), lte(subtitleSearches.nextSearchAt, now))))
        .orderBy(
          desc(sql`${subtitleSearches.mediaFileId} IS NULL`),
          desc(mediaFiles.createdAt),
          asc(subtitleSearches.nextSearchAt),
        )
        .limit(limit)
      const targets: SubtitleSearchTarget[] = []
      for (const row of rows) {
        const file = toMediaFileRecord(row.file)
        const [title] = await db
          .select({ title: jfMediaItems.title, originalTitle: jfMediaItems.originalTitle, year: jfMediaItems.year })
          .from(jfMediaItems)
          .where(
            and(
              eq(jfMediaItems.tmdbId, file.tmdbId),
              eq(jfMediaItems.type, file.mediaType === 'movie' ? 'Movie' : 'Series'),
            ),
          )
          .limit(1)
        const [runtime] = await db
          .select({ runtimeTicks: jfMediaItems.runtimeTicks })
          .from(jfMediaFiles)
          .innerJoin(jfMediaItems, eq(jfMediaItems.id, jfMediaFiles.mediaItemId))
          .where(and(eq(jfMediaFiles.storageId, file.storageId), eq(jfMediaFiles.remotePath, file.objectKey)))
          .limit(1)
        targets.push({
          file,
          title: title?.title ?? null,
          originalTitle: title?.originalTitle ?? null,
          year: title?.year ?? null,
          runtimeMs: runtime?.runtimeTicks ? Math.round(runtime.runtimeTicks / TICKS_PER_MS) : null,
          state: row.state ? toState(row.state) : null,
        })
      }
      return targets
    },

    async saveSearch(state: SubtitleSearchState) {
      const { mediaFileId, ...values } = state
      await db
        .insert(subtitleSearches)
        .values(state)
        .onConflictDoUpdate({ target: subtitleSearches.mediaFileId, set: values })
    },

    async coverage() {
      const [files] = await db
        .select({
          total: count(),
          withChinese: sql<number>`coalesce(sum(case when ${subtitleSearches.status} = 'found' then 1 else 0 end), 0)`,
          embedded: sql<number>`coalesce(sum(case when ${subtitleSearches.foundIn} = 'embedded' then 1 else 0 end), 0)`,
        })
        .from(mediaFiles)
        .innerJoin(storages, eq(storages.id, mediaFiles.storageId))
        .leftJoin(subtitleSearches, eq(subtitleSearches.mediaFileId, mediaFiles.id))
        .where(liveFile)
      const [fetched] = await db
        .select({ total: count() })
        .from(fetchedSubtitles)
        .innerJoin(mediaFiles, eq(mediaFiles.id, fetchedSubtitles.mediaFileId))
        .innerJoin(storages, eq(storages.id, mediaFiles.storageId))
        .where(liveFile)
      const [stored] = await db
        .select({ total: count() })
        .from(jfMediaSubtitles)
        .where(ne(jfMediaSubtitles.storageId, FETCHED_SUBTITLE_STORAGE_ID))
      return {
        total: files?.total ?? 0,
        withChinese: Number(files?.withChinese ?? 0),
        embedded: Number(files?.embedded ?? 0),
        external: (fetched?.total ?? 0) + (stored?.total ?? 0),
      }
    },

    async listMissing({ page, pageSize }) {
      const missing = and(liveFile, or(isNull(subtitleSearches.status), eq(subtitleSearches.status, 'missing')))
      const machine = db
        .select({ mediaFileId: fetchedSubtitles.mediaFileId })
        .from(fetchedSubtitles)
        .where(eq(fetchedSubtitles.origin, 'machine'))
      const [rows, totals] = await Promise.all([
        db
          .select({
            file: mediaFiles,
            nextSearchAt: subtitleSearches.nextSearchAt,
            searched: sql<number>`${subtitleSearches.mediaFileId} IS NOT NULL`,
            machine: sql<number>`${mediaFiles.id} IN ${machine}`,
            title: sql<
              string | null
            >`(select ${jfMediaItems.title} from ${jfMediaItems} where ${jfMediaItems.tmdbId} = ${mediaFiles.tmdbId} and ${jfMediaItems.type} = case ${mediaFiles.mediaType} when 'movie' then 'Movie' else 'Series' end limit 1)`,
            posterPath: sql<
              string | null
            >`(select ${jfMediaItems.posterPath} from ${jfMediaItems} where ${jfMediaItems.tmdbId} = ${mediaFiles.tmdbId} and ${jfMediaItems.type} = case ${mediaFiles.mediaType} when 'movie' then 'Movie' else 'Series' end limit 1)`,
          })
          .from(mediaFiles)
          .innerJoin(storages, eq(storages.id, mediaFiles.storageId))
          .leftJoin(subtitleSearches, eq(subtitleSearches.mediaFileId, mediaFiles.id))
          .where(missing)
          .orderBy(desc(mediaFiles.createdAt), asc(mediaFiles.id))
          .limit(pageSize)
          .offset((page - 1) * pageSize),
        db
          .select({ total: count() })
          .from(mediaFiles)
          .innerJoin(storages, eq(storages.id, mediaFiles.storageId))
          .leftJoin(subtitleSearches, eq(subtitleSearches.mediaFileId, mediaFiles.id))
          .where(missing),
      ])
      return {
        items: rows.map((row) => ({
          mediaFileId: row.file.id,
          mediaType: row.file.mediaType,
          tmdbId: row.file.tmdbId,
          title: row.title,
          seasonNumber: row.file.seasonNumber,
          episodeNumber: row.file.episodeNumber,
          posterPath: row.posterPath,
          machineTranslated: Boolean(row.machine),
          nextSearchAt: row.nextSearchAt,
          searched: Boolean(row.searched),
        })),
        total: totals[0]?.total ?? 0,
      }
    },

    async requeueMissing(now) {
      const rows = await db
        .update(subtitleSearches)
        .set({ nextSearchAt: now })
        .where(eq(subtitleSearches.status, 'missing'))
        .returning({ id: subtitleSearches.mediaFileId })
      return rows.length
    },
  }
}

function toState(row: typeof subtitleSearches.$inferSelect): SubtitleSearchState {
  return {
    mediaFileId: row.mediaFileId,
    status: row.status,
    foundIn: row.foundIn,
    attempts: row.attempts,
    firstSearchedAt: row.firstSearchedAt,
    lastSearchedAt: row.lastSearchedAt,
    nextSearchAt: row.nextSearchAt,
  }
}
