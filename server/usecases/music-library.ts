import type {
  MusicAlbumDetails,
  MusicCollectionDetails,
  MusicCollectionSummary,
  MusicFavoriteTrackInput,
  MusicReleaseKind,
} from '@shared/types'
import type { Deps } from './deps'
import { resolveMusicTargets } from './media-sources'
import { getMusicCollectionWithSubscription } from './media-subscriptions'
import { deferAlbumArtwork, findAlbumArtwork, MUSIC_ARTWORK_VIEW_LIMIT } from './music-artwork'
import type { MusicTrackInput } from './ports'

/** The member's playlists or saved albums; a saved MusicBrainz album shows Deezer's cover when it has one. */
export async function listMusicCollections(
  deps: Deps,
  userId: string,
  kind: 'playlist' | 'album',
): Promise<MusicCollectionSummary[]> {
  const collections = await deps.musicCollectionsRepo.listLibrary(userId, kind)
  const albums = collections.filter((item) => item.kind === 'album' && item.provider === 'musicbrainz')
  if (albums.length === 0) return collections
  const queries = albums.map((album) => ({ key: album.externalId, title: album.title, artist: album.ownerName }))
  const covers = await findAlbumArtwork(deps, queries, false, { maxUnknown: MUSIC_ARTWORK_VIEW_LIMIT })
  deferAlbumArtwork(deps, queries)
  return collections.map((item) => {
    const cover = item.kind === 'album' && item.provider === 'musicbrainz' ? covers.get(item.externalId) : undefined
    return cover ? { ...item, coverUrl: cover.thumbnailUrl } : item
  })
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
  const album = await deps.musicProvider.details(await resolveMusicTargets(deps), mediaKey)
  const now = new Date().toISOString()
  const collection = await deps.musicCollectionsRepo.upsert(userId, {
    connectorId: null,
    kind: 'album',
    provider: 'musicbrainz',
    externalId: mediaKey,
    title: album.title,
    description: album.disambiguation,
    coverUrl: album.coverArt.frontUrl ?? album.coverArt.frontThumbnailUrl,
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

function albumTracks(album: MusicAlbumDetails, addedAt: string): MusicTrackInput[] {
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
          coverUrl: album.coverArt.frontThumbnailUrl ?? album.coverArt.frontUrl,
          metadataUpdatedAt: addedAt,
          discNumber: medium.position,
          trackNumber: track.position,
        },
        coverUrl: album.coverArt.frontThumbnailUrl ?? album.coverArt.frontUrl,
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
