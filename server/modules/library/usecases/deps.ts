// What the library use cases are given (ADR 0024): the module's own ports, the modules it stands
// on, and what `composition.ts` passes in from the runtime.
import type { Identity } from '@server/modules/identity'
import type { Metadata } from '@server/modules/metadata'
import type { Events, Platform } from '@server/modules/platform'
import type { StorageDeps, StoredFileProxy } from '@server/modules/storage'
import type { SubtitleSourceId } from '@shared/types/metadata'
import type { Library, SubtitleProvider, SubtitleTranslator } from '../ports'
import type { LibraryKind, LibraryKindDeps, MusicLibraryKind } from './kinds'

/** Each media kind's library face (ADR 0024, decision 9). */
export interface LibraryMediaKinds {
  library: readonly LibraryKind[]
  video: { library: LibraryKind }
  music: { library: MusicLibraryKind }
}

export type LibraryDeps = Library &
  LibraryKindDeps &
  StorageDeps &
  Pick<Platform, 'leases' | 'siteSettings'> &
  Pick<Identity, 'userSettings'> &
  Metadata & {
    storedFileProxy: StoredFileProxy
    mediaKinds: LibraryMediaKinds
    /** Runs work after the response, on a Worker's waitUntil. */
    defer?: (work: () => Promise<void>) => void
    subtitleProviders: Record<SubtitleSourceId, SubtitleProvider>
    subtitleTranslator: SubtitleTranslator
    /** Tells the requests what the library filed (`file.filed`). */
    events: Events
  }
