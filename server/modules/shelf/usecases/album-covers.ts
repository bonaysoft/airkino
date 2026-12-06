// The covers of the albums the library holds or members saved, read again on a schedule: an album
// a member saved is a virtual item of the catalog, due for its cover like a held one.

import { MetadataBusyError } from '@server/kernel/errors'
import { claimMetadataRead, completeAlbumCover } from '@server/modules/library'
import { metadataCooldownUntil, noteMetadataBusy, readMusicAlbum } from '@server/modules/metadata'
import type { ShelfDeps } from './deps'

/** How many album covers one run reads. */
export const ARTWORK_BACKFILL_ALBUM_LIMIT = 6
const COVER_RETRY_MS = 24 * 60 * 60 * 1000
const COVER_REFRESH_MS = 30 * COVER_RETRY_MS

/**
 * Reads again the covers of the albums the library holds or members saved, whose cover is missing
 * or old, by when each album's card was last read.
 */
export async function backfillMusicArtwork(deps: ShelfDeps, now = Date.now()): Promise<void> {
  if (!deps.musicDetail || (await isMetadataCoolingDown(deps, now))) return
  const release = await claimMetadataRead(deps.leases, 'music-library-artwork-backfill')
  if (!release) return
  try {
    const due = await deps.albumCoversRepo.listDue(
      { retryBefore: now - COVER_RETRY_MS, refreshBefore: now - COVER_REFRESH_MS },
      ARTWORK_BACKFILL_ALBUM_LIMIT,
    )
    for (const album of due) {
      if (await isMetadataCoolingDown(deps, now)) break
      let cover: string | null | undefined
      try {
        cover = completeAlbumCover(await readMusicAlbum(deps, album.albumKey))
      } catch (error) {
        // A busy read leaves the album due, since it is due by when its card was last read.
        if (error instanceof MetadataBusyError) {
          await noteMetadataBusy(deps, error, now)
          break
        }
      }
      await deps.musicLibraryRepo.updateAlbumCover(album.itemId, cover ?? null)
    }
  } finally {
    await release()
  }
}

async function isMetadataCoolingDown(deps: ShelfDeps, now: number): Promise<boolean> {
  return (await metadataCooldownUntil(deps, now)) !== null
}
