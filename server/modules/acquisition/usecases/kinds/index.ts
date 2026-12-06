// The acquisition faces of the media kinds, and the questions answered by asking each in turn.

import type { ArchiveSubject } from '@server/domain/archive-layout'
import { getAirkinoDownloadResourceDirectory, parseAirkinoDownloadResourceType } from '@shared/download-metadata'
import type { DownloadRecord } from '../../ports'
import type { AcquisitionKind, AcquisitionKindDeps } from './kind'

export { createBookAcquisitionKind } from './book'
export type { AcquisitionKind, AcquisitionKindDeps, SearchPlan, SearchWanted, TitleCardRead } from './kind'
export { createMusicAcquisitionKind } from './music'
export { createVideoAcquisitionKind, type VideoAcquisitionKind } from './video'

/**
 * How a download's files are laid out: as its kind lays out its works, or, for a download of no
 * kind (or whose work the kind cannot name), kept by their own names in its category's folder.
 */
export async function archiveSubject(
  kinds: readonly AcquisitionKind[],
  deps: AcquisitionKindDeps,
  download: DownloadRecord,
): Promise<ArchiveSubject> {
  for (const kind of kinds) {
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
