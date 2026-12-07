import { ResourceConflictError, ResourceNotFoundError } from '@server/kernel/errors'
import { type PageQuery, pageWindow } from '@server/kernel/http'
import { resolveSourceTarget } from '@server/modules/metadata'
import type { StorageScanFileCandidate, StorageScanFileMatch } from '@shared/types/library'
import { rankScanCandidates } from '../domain/scan-match'
import type { StorageScanFileRecord } from '../ports'
import { fileStoredObject, type StorageScanDeps } from './files'

export async function listUnidentifiedFiles(
  deps: StorageScanDeps,
  input: { storageId?: string; page: PageQuery },
): Promise<{ items: StorageScanFileRecord[]; total: number; countsByStorage: Record<string, number> }> {
  const [page, countsByStorage] = await Promise.all([
    deps.unidentifiedFilesRepo.list({ status: 'unidentified', storageId: input.storageId, ...pageWindow(input.page) }),
    deps.unidentifiedFilesRepo.countByStorage('unidentified'),
  ])
  return { ...page, countsByStorage }
}

export async function scanFileCandidates(deps: StorageScanDeps, id: string): Promise<StorageScanFileCandidate[]> {
  const file = await requireUnidentified(deps, id)
  if (!file.guess.title.trim()) return []
  const source = await resolveSourceTarget(deps, 'tmdb')
  const results = await deps.mediaProvider.search(source, file.guess.title)
  return rankScanCandidates(file.guess, file.collectionType, results)
}

export async function matchScanFile(
  deps: StorageScanDeps,
  id: string,
  match: StorageScanFileMatch,
  now = Date.now(),
): Promise<StorageScanFileRecord> {
  const file = await requireUnidentified(deps, id)
  await fileStoredObject(
    deps,
    { from: 'match', match, path: file.path },
    { storageId: file.storageId, key: file.objectKey, path: file.path, name: file.name, sizeBytes: file.sizeBytes },
  )
  if (!(await deps.unidentifiedFilesRepo.resolve(id, { status: 'matched', match, updatedAt: now }))) {
    throw new ResourceConflictError('The file was matched or skipped meanwhile.')
  }
  return { ...file, status: 'matched', match, updatedAt: now }
}

export async function skipScanFile(
  deps: StorageScanDeps,
  id: string,
  now = Date.now(),
): Promise<StorageScanFileRecord> {
  const file = await requireUnidentified(deps, id)
  if (!(await deps.unidentifiedFilesRepo.resolve(id, { status: 'skipped', match: null, updatedAt: now }))) {
    throw new ResourceConflictError('The file was matched or skipped meanwhile.')
  }
  return { ...file, status: 'skipped', updatedAt: now }
}

async function requireUnidentified(deps: StorageScanDeps, id: string): Promise<StorageScanFileRecord> {
  const file = await deps.unidentifiedFilesRepo.get(id)
  if (!file) throw new ResourceNotFoundError('File not found.')
  if (file.status !== 'unidentified') throw new ResourceConflictError('The file is no longer unidentified.')
  return file
}
