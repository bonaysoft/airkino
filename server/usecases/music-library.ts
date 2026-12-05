import type {
  MusicAlbumDetails,
  MusicCollectionDetails,
  MusicCollectionSummary,
  MusicFavoriteTrackInput,
  MusicReleaseKind,
} from '@shared/types'
import type { Deps } from './deps'
import { getMusicCollectionWithSubscription } from './media-subscriptions'
import { readMusicAlbum } from './music-detail'
import { albumCoverRetryAt, completeAlbumCover } from './music-files'
import type { MusicTrackInput } from './ports'
import { ResourceUpstreamError } from './resource-errors'

/** The member's playlists or saved albums; a saved MusicBrainz album shows Deezer's cover when it has one. */
export async function listMusicCollections(
  deps: Deps,
  userId: string,
  kind: 'playlist' | 'album',
): Promise<MusicCollectionSummary[]> {
  return deps.musicCollectionsRepo.listLibrary(userId, kind)
}

export function getMusicCollection(deps: Deps, userId: string, id: string): Promise<MusicCollectionDetails | null> {
  return getMusicCollectionWithSubscription(deps, userId, id)
}

export async function removeMusicCollection(deps: Deps, userId: string, id: string): Promise<boolean> {
  const collection = await deps.musicCollectionsRepo.get(userId, id)
  if (!collection) return false
  const subscription = await deps.mediaSubscriptionsRepo.find(userId, 'music_collection', id)
  if (subscription?.enabled)
    await deps.mediaSubscriptionsRepo.disable(userId, subscription.id, new Date().toISOString())
  if (collection.connectorId) {
    await deps.musicCollectionsRepo.setLibraryAdded(userId, id, null)
    await deps.musicCollectionsRepo.replaceTracks(id, [])
    return true
  }
  return deps.musicCollectionsRepo.delete(userId, id)
}

export async function getFavoriteSongs(deps: Deps, userId: string): Promise<MusicCollectionDetails | null> {
  const collection = await deps.musicCollectionsRepo.find(userId, 'airkino', 'favorite-songs')
  return collection ? getMusicCollectionWithSubscription(deps, userId, collection.id) : null
}

export async function setFavoriteSong(
  deps: Deps,
  userId: string,
  track: MusicFavoriteTrackInput,
  selected: boolean,
): Promise<MusicCollectionDetails | null> {
  const existing = await deps.musicCollectionsRepo.find(userId, 'airkino', 'favorite-songs')
  if (!existing && !selected) return null
  const now = new Date().toISOString()
  const collection =
    existing ??
    (await deps.musicCollectionsRepo.upsert(userId, {
      connectorId: null,
      kind: 'favorites',
      provider: 'airkino',
      externalId: 'favorite-songs',
      title: 'Favorite Songs',
      description: null,
      coverUrl: null,
      ownerName: null,
      trackCount: 0,
      libraryAddedAt: now,
      remoteUpdatedAt: null,
      lastSyncedAt: now,
    }))
  const details = await deps.musicCollectionsRepo.getDetails(userId, collection.id)
  const tracks = (details?.tracks ?? []).map(toTrackInput)
  const currentIndex = tracks.findIndex((item) => item.mediaKey === track.mediaKey)
  if (selected && currentIndex === -1) tracks.push({ ...track, addedAt: now })
  if (!selected && currentIndex !== -1) tracks.splice(currentIndex, 1)
  await deps.musicCollectionsRepo.replaceTracks(collection.id, tracks)
  await deps.musicCollectionsRepo.updateSnapshot(userId, collection.id, {
    trackCount: tracks.length,
    lastSyncedAt: now,
  })
  return getMusicCollectionWithSubscription(deps, userId, collection.id)
}

export async function removeFavoriteSong(deps: Deps, userId: string, mediaKey: string): Promise<void> {
  const collection = await getFavoriteSongs(deps, userId)
  const track = collection?.tracks.find((item) => item.mediaKey === mediaKey)
  if (track) await setFavoriteSong(deps, userId, track, false)
}

export async function saveMusicAlbum(deps: Deps, userId: string, mediaKey: string): Promise<MusicCollectionDetails> {
  return saveReadMusicAlbum(deps, userId, mediaKey, await readMusicAlbum(deps, mediaKey))
}

/** Saves an album to the member's albums from details already read. */
export async function saveReadMusicAlbum(
  deps: Deps,
  userId: string,
  mediaKey: string,
  album: MusicAlbumDetails & { degraded: boolean },
): Promise<MusicCollectionDetails> {
  if (album.degraded || !album.preferredRelease) {
    const existing = await deps.musicCollectionsRepo.find(userId, 'musicbrainz', mediaKey)
    const details = existing && (await getMusicCollectionWithSubscription(deps, userId, existing.id))
    if (details) return details
    throw new ResourceUpstreamError('Complete album details are unavailable.')
  }
  const nowMs = Date.now()
  const now = new Date(nowMs).toISOString()
  const coverUrl = completeAlbumCover(album) ?? null
  const collection = await deps.musicCollectionsRepo.upsert(userId, {
    connectorId: null,
    kind: 'album',
    provider: 'musicbrainz',
    externalId: mediaKey,
    title: album.title,
    description: album.disambiguation,
    coverUrl,
    coverRetryAt: albumCoverRetryAt(coverUrl, nowMs),
    ownerName: album.artist,
    trackCount: album.media.reduce((total, medium) => total + medium.tracks.length, 0),
    libraryAddedAt: now,
    remoteUpdatedAt: null,
    lastSyncedAt: now,
  })
  await deps.musicCollectionsRepo.replaceTracks(collection.id, albumTracks(album, now))
  const details = await getMusicCollectionWithSubscription(deps, userId, collection.id)
  if (!details) throw new Error('Music album disappeared after it was saved.')
  return details
}

function albumTracks(album: MusicAlbumDetails & { degraded: boolean }, addedAt: string): MusicTrackInput[] {
  return album.media.flatMap((medium) =>
    medium.tracks.map((track) => {
      const externalId = track.recordingMbid ?? `${album.releaseGroupMbid}:${medium.position}:${track.position}`
      return {
        provider: 'musicbrainz',
        externalId,
        mediaKey: track.recordingMediaKey ?? `musicbrainz:recording:${externalId}`,
        title: track.title,
        artists: album.artist ? [album.artist] : [],
        release: {
          provider: 'musicbrainz',
          externalId: album.releaseGroupMbid,
          title: album.title,
          artists: album.artist ? [album.artist] : [],
          releaseDate: album.releaseDate ?? album.firstReleaseDate,
          releaseType: normalizeMusicBrainzReleaseType(album.primaryType),
          providerReleaseType: album.primaryType,
          coverUrl: completeAlbumCover(album) ?? null,
          metadataUpdatedAt: addedAt,
          discNumber: medium.position,
          trackNumber: track.position,
        },
        coverUrl: completeAlbumCover(album) ?? null,
        durationMs: track.lengthMs,
        isrcs: track.isrcs,
        addedAt,
      }
    }),
  )
}

function toTrackInput(track: MusicCollectionDetails['tracks'][number]): MusicTrackInput {
  return {
    provider: track.provider,
    externalId: track.externalId,
    mediaKey: track.mediaKey,
    title: track.title,
    artists: track.artists,
    release: track.release
      ? {
          provider: track.release.provider,
          externalId: track.release.externalId,
          title: track.release.title,
          artists: track.release.artists,
          releaseDate: track.release.releaseDate,
          releaseType: track.release.releaseType,
          providerReleaseType: track.release.providerReleaseType,
          coverUrl: track.release.coverUrl,
          discNumber: track.release.discNumber,
          trackNumber: track.release.trackNumber,
        }
      : null,
    coverUrl: track.coverUrl,
    durationMs: track.durationMs,
    isrcs: track.isrcs,
    addedAt: track.addedAt,
  }
}

function normalizeMusicBrainzReleaseType(value: string | null): MusicReleaseKind {
  const normalized = value?.trim().toLowerCase()
  if (normalized === 'album') return 'album'
  if (normalized === 'single') return 'single'
  if (normalized === 'ep') return 'ep'
  if (normalized === 'broadcast') return 'broadcast'
  return normalized ? 'other' : 'unknown'
}
