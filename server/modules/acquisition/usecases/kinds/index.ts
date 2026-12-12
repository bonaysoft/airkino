import { NoArchivableFilesError } from '@server/kernel/errors'
import { getDownloadResourceDirectory, parseDownloadResourceType } from '@shared/download-metadata'
import type { StorageDirectories } from '@shared/types/storage'
import type { DownloadRecord } from '../../ports'
import type { ArchiveSubject } from '../named-archive'
import type { AcquisitionKind, AcquisitionKindDeps } from './kind'

export { createBookAcquisitionKind } from './book'
export type { AcquisitionKind, AcquisitionKindDeps, SearchPlan, SearchWanted, TitleCardRead } from './kind'
export { createMusicAcquisitionKind } from './music'
export { createVideoAcquisitionKind, type VideoAcquisitionKind } from './video'

export async function archiveSubject(
  kinds: readonly AcquisitionKind[],
  deps: AcquisitionKindDeps,
  download: DownloadRecord,
  directories?: StorageDirectories | null,
): Promise<ArchiveSubject> {
  for (const kind of kinds) {
    const subject = await kind.archiveSubject(deps, download, directories)
    if (subject) return subject
  }
  const type = parseDownloadResourceType(download.spec.category)
  const directory = getDownloadResourceDirectory(download.spec.category, directories) ?? 'Downloads'
  if (type === 'music' || type === 'ebook' || type === 'audiobook' || download.resourceKind === 'music_track') {
    throw new NoArchivableFilesError()
  }
  const folder = `${directory}/${download.spec.title || download.id}`
  return { kind: 'files', folder, accept: ['video', 'audio', 'book'] }
}
