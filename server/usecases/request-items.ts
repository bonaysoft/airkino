import { getMediaKeyLibraryKind, musicRequestTarget, parseMusicBrainzMediaKey } from '@shared/media-key'
import type { MusicAlbumDetails, MusicRecordingDetails } from '@shared/types'
import type { Deps } from './deps'
import { saveLibraryState } from './library'
import { readMusicAlbum, readMusicRecording } from './music-detail'
import { saveReadMusicAlbum, setFavoriteSong } from './music-library'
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
  const target = input.followScope || input.followFormat ? null : musicRequestTarget(input.mediaKey)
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

async function markRequested(
  deps: Deps,
  userId: string,
  request: RequestRecord,
  album: (MusicAlbumDetails & { degraded: boolean }) | null,
  song: MusicRecordingDetails | null,
): Promise<void> {
  if (album) {
    const saved = await deps.musicCollectionsRepo.find(userId, 'musicbrainz', request.mediaKey)
    if (!saved?.libraryAddedAt) await saveReadMusicAlbum(deps, userId, request.mediaKey, album)
    return
  }
  if (song) {
    const favorites = await deps.musicCollectionsRepo.find(userId, 'airkino', 'favorite-songs')
    const details = favorites ? await deps.musicCollectionsRepo.getDetails(userId, favorites.id) : null
    if (details?.tracks.some((track) => track.mediaKey === request.mediaKey)) return
    await setFavoriteSong(deps, userId, favoriteSong(song), true)
    return
  }
  const kind = getMediaKeyLibraryKind(request.mediaKey)
  if (kind !== 'movie' && kind !== 'tv' && kind !== 'book') return
  if ((await deps.libraryRepo.get(userId, request.mediaKey))?.savedAt) return
  await saveLibraryState(deps, userId, { mediaKey: request.mediaKey, kind })
}

function albumDisplay(album: MusicAlbumDetails): RequestDisplay {
  return {
    title: album.title,
    year: album.releaseYear,
    imageUrl: album.coverArt.frontThumbnailUrl ?? album.coverArt.frontUrl,
  }
}

function favoriteSong(song: MusicRecordingDetails) {
  const artists = song.artists.map((artist) => artist.name)
  const coverUrl = song.album ? (song.album.coverArt.frontThumbnailUrl ?? song.album.coverArt.frontUrl) : null
  return {
    provider: 'musicbrainz',
    externalId: parseMusicBrainzMediaKey(song.mediaKey)?.mbid ?? song.mediaKey,
    mediaKey: song.mediaKey,
    title: song.title,
    artists,
    release: song.album
      ? {
          id: `musicbrainz:${song.album.releaseGroupMbid}`,
          provider: 'musicbrainz',
          externalId: song.album.releaseGroupMbid,
          title: song.album.title,
          artists,
          releaseDate: song.album.releaseYear,
          releaseType: 'unknown' as const,
          providerReleaseType: song.album.primaryType,
          coverUrl,
          discNumber: null,
          trackNumber: null,
        }
      : null,
    coverUrl,
    durationMs: song.durationMs,
    isrcs: song.isrcs,
  }
}
