// The match workspace (G19): video files a storage scan could not identify wait here until an
// administrator matches each to a TMDB title, which adds it to the libraries and the media
// index, or skips it, after which no scan offers it again.

import { placeMatchedFile } from '@server/domain/media-file'
import { rankScanCandidates } from '@server/domain/scan-match'
import { generateUuidV7 } from '@server/domain/uuidv7'
import { ResourceConflictError, ResourceNotFoundError } from '@server/kernel/errors'
import { resolveSourceTarget } from '@server/modules/metadata'
import type { StorageScanFileCandidate, StorageScanFileMatch } from '@shared/types'
import type { Deps } from './deps'
import type { MediaServerTitle, StorageScanFileRecord } from './ports'

/** The most unidentified files the workspace lists at once. */
export const UNIDENTIFIED_FILES_LIMIT = 200

export function listUnidentifiedFiles(deps: Deps, input: { storageId?: string }): Promise<StorageScanFileRecord[]> {
  return deps.unidentifiedFilesRepo.list({ status: 'unidentified', ...input, limit: UNIDENTIFIED_FILES_LIMIT })
}

/** The system's guesses for a file: a TMDB search for the title its name gives, ranked. */
export async function scanFileCandidates(deps: Deps, id: string): Promise<StorageScanFileCandidate[]> {
  const file = await requireUnidentified(deps, id)
  if (!file.guess.title.trim()) return []
  const source = await resolveSourceTarget(deps, 'tmdb')
  const results = await deps.mediaProvider.search(source, file.guess.title)
  return rankScanCandidates(file.guess, file.collectionType, results)
}

/**
 * Matches an unidentified file to a TMDB title: the file leaves the libraries' placeholder,
 * joins them as that title, and is indexed so the library lists it.
 */
export async function matchScanFile(
  deps: Deps,
  id: string,
  match: StorageScanFileMatch,
  now = Date.now(),
): Promise<StorageScanFileRecord> {
  const file = await requireUnidentified(deps, id)
  const source = await resolveSourceTarget(deps, 'tmdb')
  const title: MediaServerTitle =
    match.kind === 'movie'
      ? { kind: 'movie', tmdbId: match.tmdbId }
      : { kind: 'episode', tmdbId: match.tmdbId, seasonNumber: match.seasonNumber, episodeNumber: match.episodeNumber }

  await deps.mediaServerCatalog.removeUnidentifiedFile(file.storageId, file.objectKey)
  await deps.mediaServerCatalog.addKnownFile(source, title, {
    storageId: file.storageId,
    key: file.objectKey,
    path: file.path,
    name: file.name,
    sizeBytes: file.sizeBytes,
  })
  const imdbId = await deps.mediaProvider.imdbId(source, match.kind, match.tmdbId)
  await deps.mediaFilesRepo.create({
    id: generateUuidV7(now),
    ...placeMatchedFile(file.name, match),
    imdbId,
    storageId: file.storageId,
    objectKey: file.objectKey,
    fileName: file.name,
    sizeBytes: file.sizeBytes,
    infoHash: null,
    fileIdx: null,
    downloadId: null,
    createdAt: now,
    updatedAt: now,
  })
  if (!(await deps.unidentifiedFilesRepo.resolve(id, { status: 'matched', match, updatedAt: now }))) {
    throw new ResourceConflictError('The file was matched or skipped meanwhile.')
  }
  return { ...file, status: 'matched', match, updatedAt: now }
}

/** Skips a file: it leaves the workspace, and later scans do not offer it again. */
export async function skipScanFile(deps: Deps, id: string, now = Date.now()): Promise<StorageScanFileRecord> {
  const file = await requireUnidentified(deps, id)
  if (!(await deps.unidentifiedFilesRepo.resolve(id, { status: 'skipped', match: null, updatedAt: now }))) {
    throw new ResourceConflictError('The file was matched or skipped meanwhile.')
  }
  return { ...file, status: 'skipped', updatedAt: now }
}

async function requireUnidentified(deps: Deps, id: string): Promise<StorageScanFileRecord> {
  const file = await deps.unidentifiedFilesRepo.get(id)
  if (!file) throw new ResourceNotFoundError('File not found.')
  if (file.status !== 'unidentified') throw new ResourceConflictError('The file is no longer unidentified.')
  return file
}
