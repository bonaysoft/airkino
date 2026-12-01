import type { StoredFile, StoredFilePage } from '@server/usecases/ports'

/** One page of a folder's entries: its files, its subfolders, and where its next page starts. */
export interface FolderPage<Folder> {
  files: StoredFile[]
  folders: Folder[]
  next: string | null
}

interface WalkState<Folder> {
  current: Folder
  page: string | null
  pending: Folder[]
}

/**
 * Lists every file under `root` one folder page at a time, for storages whose API lists a
 * single folder. The returned cursor holds the folders still to visit, so a walk can resume
 * in a later request.
 */
export async function walkFolders<Folder>(
  root: Folder,
  cursor: string | null,
  listPage: (folder: Folder, page: string | null) => Promise<FolderPage<Folder>>,
): Promise<StoredFilePage> {
  const state: WalkState<Folder> = cursor ? JSON.parse(cursor) : { current: root, page: null, pending: [] }
  const result = await listPage(state.current, state.page)
  const pending = [...state.pending, ...result.folders]
  let next: WalkState<Folder> | null = null
  if (result.next) next = { current: state.current, page: result.next, pending }
  else if (pending.length > 0) next = { current: pending[0], page: null, pending: pending.slice(1) }
  return { files: result.files, cursor: next ? JSON.stringify(next) : null }
}

/** Joins a parent path and a name with `/`, for a parent that may be the root. */
export function joinPath(parent: string, name: string): string {
  return parent ? `${parent}/${name}` : name
}

/** A path without leading or trailing slashes. */
export function trimPath(path: string): string {
  return path.trim().replace(/^\/+|\/+$/gu, '')
}

/** The last segment of a `/`-separated path. */
export function baseName(path: string): string {
  return path.split('/').pop() ?? path
}
