// The media kinds, and the questions answered by asking each in turn.

import type { ArchiveSubject } from '@server/domain/archive-layout'
import type { CatalogKey } from '@server/modules/library'
import { getAirkinoDownloadResourceDirectory, parseAirkinoDownloadResourceType } from '@shared/download-metadata'
import type { RequestKind } from '@shared/types'
import type { Deps } from '../deps'
import type { DownloadRecord } from '../ports'
import { bookKind } from './book'
import type { MediaKind, RequestTarget } from './kind'
import { musicKind } from './music'
import { videoKind } from './video'

export { bookKind, downloadBookFormat, MISSING_FORMAT_SEARCH_MS } from './book'
export type {
  FileSource,
  Found,
  FulfilmentOutcome,
  FulfilmentRun,
  ItemOfOptions,
  MediaKind,
  RequestTarget,
  RequestView,
  SearchPlan,
  SearchWanted,
} from './kind'
export { isAlbumKey, musicKind } from './music'
export { videoKind } from './video'

export const MEDIA_KINDS: readonly MediaKind[] = [videoKind, musicKind, bookKind]

/** The kind whose works a request asks for, by the quota it counts against. */
export function kindOfRequest(request: { kind: RequestKind }): MediaKind {
  return request.kind === 'music' ? musicKind : request.kind === 'book' ? bookKind : videoKind
}

/** The kind a requested work is, with the item the request names; null for a work no kind requests. */
export function requestedItem(target: RequestTarget): { kind: MediaKind; key: CatalogKey } | null {
  for (const kind of MEDIA_KINDS) {
    const key = kind.requestedItem(target)
    if (key) return { kind, key }
  }
  return null
}

/** The kind a download's files are, by its media key and category; null for a download of no kind. */
export function kindOfDownload(download: { mediaKey: string; category?: string | null }): MediaKind | null {
  return MEDIA_KINDS.find((kind) => kind.owns(download)) ?? null
}

/**
 * How a download's files are laid out: as its kind lays out its works, or, for a download of no
 * kind (or whose work the kind cannot name), kept by their own names in its category's folder.
 */
export async function archiveSubject(deps: Deps, download: DownloadRecord): Promise<ArchiveSubject> {
  for (const kind of MEDIA_KINDS) {
    const subject = await kind.archiveSubject(deps, download)
    if (subject) return subject
  }
  const type = parseAirkinoDownloadResourceType(download.spec.category)
  const directory = getAirkinoDownloadResourceDirectory(download.spec.category) ?? 'Downloads'
  if (type === 'music') {
    return {
      kind: 'files',
      folder: [directory, download.spec.targetSubdirectory].filter(Boolean).join('/'),
      accept: ['audio'],
    }
  }
  const folder = `${directory}/${download.spec.title || download.id}`
  if (type === 'ebook') return { kind: 'files', folder, accept: ['book'] }
  if (type === 'audiobook') return { kind: 'files', folder, accept: ['audio'] }
  return { kind: 'files', folder, accept: ['video', 'audio', 'book'] }
}
