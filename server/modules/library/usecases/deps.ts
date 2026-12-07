import type { Identity } from '@server/modules/identity'
import type { Metadata } from '@server/modules/metadata'
import type { Events, Platform } from '@server/modules/platform'
import type { StorageDeps, StoredFileProxy } from '@server/modules/storage'
import type { SubtitleSourceId } from '@shared/types/metadata'
import type { Library, SubtitleProvider, SubtitleTranslator } from '../ports'
import type { LibraryKind, LibraryKindDeps, MusicLibraryKind } from './kinds'

export interface LibraryMediaKinds {
  library: readonly LibraryKind[]
  video: { library: LibraryKind }
  music: { library: MusicLibraryKind }
}

export type LibraryDeps = Library &
  LibraryKindDeps &
  StorageDeps &
  Pick<Platform, 'leases' | 'siteSettings' | 'jobsRepo' | 'jobQueue'> &
  Pick<Identity, 'userSettings'> &
  Metadata & {
    storedFileProxy: StoredFileProxy
    mediaKinds: LibraryMediaKinds
    defer?: (work: () => Promise<void>) => void
    subtitleProviders: Record<SubtitleSourceId, SubtitleProvider>
    subtitleTranslator: SubtitleTranslator
    events: Events
  }
