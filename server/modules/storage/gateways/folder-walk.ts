import { z } from 'zod'
import type { StoredFile, StoredFilePage } from '../ports'

export interface FolderPage<Folder> {
  files: StoredFile[]
  folders: Folder[]
  next: string | null
}

type FolderLocation = string | { id: string; path: string }

interface WalkState<Folder> {
  pages: { folder: Folder; page: string }[]
  pending: Folder[]
}

const pageToken = z.string().regex(/\S/u)
const folderRef = z.object({ id: z.string().regex(/\S/u), path: z.string() })

function resume<Folder extends FolderLocation>(root: Folder, cursor: string | null): WalkState<Folder> {
  if (cursor === null) return { pages: [], pending: [root] }
  const folder = z.custom<Folder>((value) =>
    typeof root === 'string' ? typeof value === 'string' : folderRef.safeParse(value).success,
  )
  const pending = z.array(folder)
  const saved = z.union([
    z
      .strictObject({ pages: z.array(z.object({ folder, page: pageToken })), pending })
      .refine((state) => state.pages.length + state.pending.length > 0),
    z.strictObject({ current: folder, page: pageToken.nullable(), pending }),
  ])
  try {
    const state = saved.parse(JSON.parse(cursor))
    if (!('current' in state)) return state
    return state.page
      ? { pages: [{ folder: state.current, page: state.page }], pending: state.pending }
      : { pages: [], pending: [state.current, ...state.pending] }
  } catch (cause) {
    throw new Error('Storage listing cursor is invalid.', { cause })
  }
}

const MAX_PAGES = 12
const CONCURRENCY = 2
const BATCH_MS = 5_000
const FILE_TARGET = 100

export function listingFetch(fetchImpl: typeof fetch): typeof fetch {
  const signal = AbortSignal.timeout(15_000)
  return async (input, init) => {
    let response: Response
    try {
      response = await fetchImpl(input, { ...init, signal })
    } catch (cause) {
      throw new Error('Storage listing request failed.', { cause })
    }
    if ((response.ok && response.status !== 200) || response.headers.has('Content-Range')) {
      throw new Error(`Storage listing request failed. Incomplete response (HTTP ${response.status}).`)
    }
    return response
  }
}

export async function walkFolders<Folder extends FolderLocation>(
  root: Folder,
  cursor: string | null,
  listPage: (folder: Folder, page: string | null) => Promise<FolderPage<Folder>>,
  now: () => Date = () => new Date(),
): Promise<StoredFilePage> {
  const { pages, pending } = resume(root, cursor)
  const deadline = now().getTime() + BATCH_MS
  const files: StoredFile[] = []
  const visited = new Set<string>()
  let foldersVisited = 0
  let currentFolder: string | undefined
  let remaining = MAX_PAGES
  while (remaining && (pages.length || pending.length)) {
    const count = Math.min(CONCURRENCY, remaining)
    const wave = pages.length
      ? pages.splice(0, count)
      : pending.splice(0, count).map((folder) => ({ folder, page: null }))
    const results = await Promise.allSettled(wave.map(({ folder, page }) => listPage(folder, page)))
    for (const [index, result] of results.entries()) {
      if (result.status === 'rejected') throw result.reason
      const { folder, page } = wave[index]
      const { next, folders, files: listed } = result.value
      if (page !== null) visited.add(JSON.stringify([folder, page]))
      if (next !== null) {
        if (!pageToken.safeParse(next).success) throw new Error('Storage listing returned an invalid page token.')
        if (visited.has(JSON.stringify([folder, next])))
          throw new Error('Storage listing returned a repeated page token.')
        pages.push({ folder, page: next })
      }
      pending.push(...folders)
      files.push(...listed)
      if (page === null) foldersVisited++
      currentFolder = typeof folder === 'string' ? folder : folder.path
    }
    remaining -= wave.length
    if (files.length >= FILE_TARGET || now().getTime() >= deadline) break
  }
  const pendingFolders = pending.length + pages.length
  return {
    files,
    cursor: pendingFolders ? JSON.stringify({ pages, pending }) : null,
    pendingFolders,
    currentFolder,
    foldersVisited,
  }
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
