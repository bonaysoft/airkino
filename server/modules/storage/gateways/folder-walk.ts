import type { StoredFile, StoredFilePage } from '../ports'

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

export function joinPath(parent: string, name: string): string {
  return parent ? `${parent}/${name}` : name
}

export function trimPath(path: string): string {
  return path.trim().replace(/^\/+|\/+$/gu, '')
}

export function baseName(path: string): string {
  return path.split('/').pop() ?? path
}
