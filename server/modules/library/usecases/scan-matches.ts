import { ResourceConflictError, ResourceNotFoundError } from '@server/kernel/errors'
import { type PageQuery, pageWindow } from '@server/kernel/http'
import type { StorageScanFileCandidate, StorageScanFileMatch } from '@shared/types/library'
import { folderOf } from '../domain/scan-path'
import type { StorageScanFileRecord } from '../ports'
import { fileStoredObject, type StorageScanDeps } from './files'
import { scanCandidates, sharesFolder } from './scan-candidates'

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
  return scanCandidates(deps, file)
}

export async function matchScanFile(
  deps: StorageScanDeps,
  id: string,
  match: StorageScanFileMatch,
  now = Date.now(),
): Promise<StorageScanFileRecord> {
  const file = await requireUnidentified(deps, id)
  if (!(await fileMatched(deps, file, match))) {
    throw new ResourceConflictError('The file cannot be filed as that match.')
  }
  if (!(await deps.unidentifiedFilesRepo.resolve(id, { status: 'matched', match, updatedAt: now }))) {
    throw new ResourceConflictError('The file was matched or skipped meanwhile.')
  }
  if (sharesFolder(file)) {
    const folder = await deps.unidentifiedFilesRepo.inFolder({
      storageId: file.storageId,
      collectionType: file.collectionType,
      folder: folderOf(file.path),
    })
    for (const sibling of folder) {
      if (sibling.id === file.id || !sharesFolder(sibling)) continue
      const filed = await fileMatched(deps, sibling, match).catch(() => null)
      if (filed) await deps.unidentifiedFilesRepo.resolve(sibling.id, { status: 'matched', match, updatedAt: now })
    }
  }
  return { ...file, status: 'matched', match, updatedAt: now }
}

function fileMatched(deps: StorageScanDeps, file: StorageScanFileRecord, match: StorageScanFileMatch) {
  return fileStoredObject(
    deps,
    { from: 'match', match, path: file.path },
    { storageId: file.storageId, key: file.objectKey, path: file.path, name: file.name, sizeBytes: file.sizeBytes },
  )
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
