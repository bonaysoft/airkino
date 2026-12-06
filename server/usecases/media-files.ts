import {
  type ArchivedFile,
  type MediaFilePlacement,
  placeArchivedFile,
  readAbsoluteEpisode,
} from '@server/domain/media-file'
import { generateUuidV7 } from '@server/domain/uuidv7'
import type { SourceTarget } from '@server/modules/metadata'
import { addonSources, resolveSourceTarget } from '@server/modules/metadata'
import { indexArchivedBookFile, isBookKey } from './book-files'
import type { Deps } from './deps'
import { catalogIndexedFile } from './media-server'
import { indexArchivedMusicFile, isAlbumKey } from './music-files'
import type { MediaFileRecord } from './ports'

/** How many unindexed uploads one backfill run reads, and how many of them it indexes. */
const BACKFILL_SCAN_LIMIT = 500
const BACKFILL_INDEX_LIMIT = 50

/**
 * Adds an archived film or episode file to the media index, with its IMDb id from TMDB.
 * Returns null for a file the index does not hold (not a video, or not a TMDB title).
 * Indexing a file that is already indexed changes nothing.
 */
export async function indexArchivedFile(
  deps: Deps,
  file: ArchivedFile,
  now = Date.now(),
): Promise<MediaFileRecord | null> {
  const placed = placeArchivedFile(file)
  if (!placed) return null
  const source = await resolveSourceTarget(deps, 'tmdb')
  const placement = { ...placed, ...(await absoluteEpisodePlacement(deps, source, placed, file.fileName)) }
  const imdbId = await deps.mediaProvider.imdbId(
    source,
    placement.mediaType === 'movie' ? 'movie' : 'tv',
    placement.tmdbId,
  )
  const record: MediaFileRecord = {
    id: generateUuidV7(now),
    ...placement,
    imdbId,
    storageId: file.storageId,
    objectKey: file.objectKey,
    fileName: file.fileName,
    sizeBytes: file.sizeBytes,
    infoHash: file.infoHash,
    fileIdx: file.fileIdx,
    downloadId: file.downloadId,
    createdAt: now,
    updatedAt: now,
  }
  await deps.mediaFilesRepo.create(record)
  return record
}

/**
 * The season and episode of an anime episode file numbered from the start of the series
 * (`Title - 1100.mkv`): ani.zip, through AirMeta, says the day that episode aired, and TMDB's
 * episode of the series that aired that day (in the same order on a day with several) is it.
 * Nothing when the file names its season and episode, or the episode cannot be placed.
 */
async function absoluteEpisodePlacement(
  deps: Deps,
  source: SourceTarget,
  placement: MediaFilePlacement,
  fileName: string,
): Promise<Pick<MediaFilePlacement, 'seasonNumber' | 'episodeNumber'> | null> {
  if (placement.mediaType !== 'series' || placement.episodeNumber !== null) return null
  const absolute = readAbsoluteEpisode(fileName)
  if (absolute === null) return null
  const baseUrl = (await addonSources(deps, 'anizip'))?.anizip
  const airing = baseUrl ? await deps.animeEpisodes.airing(baseUrl, placement.tmdbId, absolute) : null
  if (!airing) return null
  const day = { from: airing.date, to: airing.date }
  const schedule = await deps.mediaProvider.schedule(source, 'tv', placement.tmdbId, day)
  const episode = schedule.episodes
    .filter((candidate) => candidate.date === airing.date)
    .sort((a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber)[airing.sameDayBefore]
  return episode ? { seasonNumber: episode.seasonNumber, episodeNumber: episode.episodeNumber } : null
}

/**
 * Indexes a file as its upload completes, then adds it to the Jellyfin libraries. A failure
 * (such as TMDB being unreachable) does not fail the upload: the scheduled backfills index and
 * add the file later.
 */
export async function indexCompletedUpload(deps: Deps, credentialsSecret: string, file: ArchivedFile): Promise<void> {
  if (isBookKey(file.mediaKey)) {
    // A book's files go to the book index; the scheduled backfill retries a failure.
    await indexArchivedBookFile(deps, file).catch((error: unknown) => {
      console.warn(
        JSON.stringify({
          event: 'book_file.index.deferred',
          downloadId: file.downloadId,
          errorClass: error instanceof Error ? error.name : 'UnknownError',
        }),
      )
    })
    return
  }
  if (isAlbumKey(file.mediaKey) || file.category === 'airkino:music') {
    // An album's tracks and a connector's songs go to the music index; the scheduled backfill
    // retries a failure, and files a song once it is matched to MusicBrainz.
    await indexArchivedMusicFile(deps, file).catch((error: unknown) => {
      console.warn(
        JSON.stringify({
          event: 'music_file.index.deferred',
          downloadId: file.downloadId,
          errorClass: error instanceof Error ? error.name : 'UnknownError',
        }),
      )
    })
    return
  }
  let record: MediaFileRecord | null
  try {
    record = await indexArchivedFile(deps, file)
  } catch (error) {
    console.warn(
      JSON.stringify({
        event: 'media_file.index.deferred',
        downloadId: file.downloadId,
        errorClass: error instanceof Error ? error.name : 'UnknownError',
      }),
    )
    return
  }
  if (record) await catalogIndexedFile(deps, credentialsSecret, record)
}

/**
 * Indexes completed uploads that have no index entry yet: downloads archived before the
 * index existed, and files whose indexing failed when their upload completed.
 */
export async function backfillMediaFiles(deps: Deps): Promise<{ indexed: number; failed: number }> {
  const candidates = (await deps.mediaFilesRepo.listUnindexedArchivedFiles(BACKFILL_SCAN_LIMIT))
    .filter((file) => placeArchivedFile(file) !== null)
    .slice(0, BACKFILL_INDEX_LIMIT)
  let indexed = 0
  let failed = 0
  for (const file of candidates) {
    try {
      await indexArchivedFile(deps, file)
      indexed += 1
    } catch (error) {
      failed += 1
      console.warn(
        JSON.stringify({
          event: 'media_file.backfill.failed',
          downloadId: file.downloadId,
          errorClass: error instanceof Error ? error.name : 'UnknownError',
        }),
      )
    }
  }
  if (candidates.length > 0) {
    console.info(JSON.stringify({ event: 'media_file.backfill.completed', indexed, failed }))
  }
  return { indexed, failed }
}
