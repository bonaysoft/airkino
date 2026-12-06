// What the library use cases are given (ADR 0024): the module's own ports, the modules it stands
// on, and what the modules after it and `composition.ts` pass in.
import type { ArchivedFile } from '@server/kernel/domain/media-file'
import type { Identity } from '@server/modules/identity'
import type { Metadata } from '@server/modules/metadata'
import type { Platform } from '@server/modules/platform'
import type { StorageDeps, StoredFileProxy } from '@server/modules/storage'
import type { SubtitleSourceId } from '@shared/types'
import type { Library, SubtitleProvider, SubtitleTranslator } from '../ports'
import type { LibraryKind, LibraryKindDeps, MusicLibraryKind } from './kinds'

/** Each media kind's library face (ADR 0024, decision 9). */
export interface LibraryMediaKinds {
  library: readonly LibraryKind[]
  video: { library: LibraryKind }
  music: { library: MusicLibraryKind }
}

/** The uploads the library has not filed yet: acquisition's, which `composition.ts` passes in. */
export interface UnfiledUploads {
  /** Completed uploads no file was filed for, due for another try. */
  listUnfiled(now: number, limit: number): Promise<Array<ArchivedFile & { uploadId: string }>>
  /** Puts off the next try to file an upload. */
  deferFiling(uploadId: string, retryAt: number): Promise<void>
}

/** What else keeps an item the library would otherwise sweep: the subscriptions, passed in by `composition.ts`. */
export interface ItemKeepers {
  /** Of these items, the ones something outside the library still needs. */
  keptItems(itemIds: readonly string[]): Promise<Set<string>>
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
    unfiledUploads?: UnfiledUploads
    itemKeepers: ItemKeepers
  }
