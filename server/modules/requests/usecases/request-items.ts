import { readMusicAlbum, readMusicRecording } from '@server/modules/metadata'
import { saveLibraryState } from '@server/modules/shelf'
import { getMediaKeyLibraryKind, musicRequestTarget } from '@shared/media-key'
import type { MusicAlbumDetails, MusicRecordingDetails } from '@shared/types/metadata'
import type { RequestRecord } from '../ports'
import type { Deps } from './deps'
import { type CreateRequestInput, createRequest, type RequestActor } from './requests'

export async function requestItem(deps: Deps, actor: RequestActor, input: CreateRequestInput): Promise<RequestRecord> {
  const target = musicRequestTarget(input.mediaKey)
  const album = target === 'album' ? await readMusicAlbum(deps, input.mediaKey) : null
  const song = target === 'song' ? await readMusicRecording(deps, input.mediaKey) : null
  const created = await createRequest(deps, actor, input)
  try {
    await markRequested(deps, actor.userId, created, album, song)
  } catch (error) {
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
