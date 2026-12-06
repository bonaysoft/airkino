import { getMediaKeyLibraryKind, musicRequestTarget } from '@shared/media-key'
import type { MusicAlbumDetails, MusicRecordingDetails } from '@shared/types'
import type { Deps } from './deps'
import { saveLibraryState } from './library'
import { readMusicAlbum, readMusicRecording } from './music-detail'
import type { RequestDisplay, RequestRecord } from './ports'
import { type CreateRequestInput, createRequest, type RequestActor, songDisplay } from './requests'

/**
 * A member requests a work from its page (ADR 0022): the library is asked to hold it, and the
 * work is marked on the member's own list, wanted for a film, series or book and liked for an
 * album or a song, unless they already marked it. An album or a song is read once, for both.
 */
export async function requestItem(
  deps: Deps,
  actor: RequestActor,
  input: CreateRequestInput,
  language?: string,
): Promise<RequestRecord> {
  const target = musicRequestTarget(input.mediaKey)
  const album = target === 'album' ? await readMusicAlbum(deps, input.mediaKey) : null
  const song = target === 'song' ? await readMusicRecording(deps, input.mediaKey) : null
  const known: RequestDisplay | undefined = album ? albumDisplay(album) : song ? songDisplay(song) : undefined
  const created = await createRequest(deps, actor, input, language, known)
  try {
    await markRequested(deps, actor.userId, created, album, song)
  } catch (error) {
    // The request stands; the mark is the member's to add by hand.
    console.warn(
      JSON.stringify({
        event: 'request.mark.failed',
        mediaKey: created.mediaKey,
        message: error instanceof Error ? error.message : String(error),
      }),
    )
  }
  return created
}

/**
 * Marks the requested work on the member's own list, one way for every kind: saved, which for a
 * song is liked. A work they already marked keeps its mark.
 */
async function markRequested(
  deps: Deps,
  userId: string,
  request: RequestRecord,
  album: (MusicAlbumDetails & { degraded: boolean }) | null,
  song: MusicRecordingDetails | null,
): Promise<void> {
  const kind = musicRequestTarget(request.mediaKey) ? 'music' : getMediaKeyLibraryKind(request.mediaKey)
  if (!kind) return
  await saveLibraryState(deps, userId, { mediaKey: request.mediaKey, kind }, undefined, {
    read: { album: album ?? undefined, song: song ?? undefined },
  })
}

function albumDisplay(album: MusicAlbumDetails): RequestDisplay {
  return {
    title: album.title,
    year: album.releaseYear,
    imageUrl: album.coverArt.frontThumbnailUrl ?? album.coverArt.frontUrl,
  }
}
