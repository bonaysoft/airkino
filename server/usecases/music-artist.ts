import { parseMusicBrainzArtistKey } from '@shared/media-key'
import type { MusicArtistDetails } from '@shared/types'
import type { Deps } from './deps'
import { resolveMusicTargets } from './media-sources'
import { fanartTarget } from './metadata'
import { addonSources } from './metadata-addon-state'
import { metadataCooldownUntil, noteMetadataBusy } from './metadata-cooldown'
import { claimMetadataRead } from './metadata-read-lease'
import { foundRecord } from './music-artwork'
import type { ArtistProfileSources } from './ports'

export const ARTIST_PROFILE_FOUND_TTL_MS = 30 * 24 * 60 * 60 * 1000
export const ARTIST_PROFILE_MISSING_RETRY_MS = 7 * 24 * 60 * 60 * 1000

/** Artist facts and a composed discography, with the stored artist profile when available. */
export async function getMusicArtistPage(deps: Deps, mediaKey: string, now = Date.now()): Promise<MusicArtistDetails> {
  const mbid = parseMusicBrainzArtistKey(mediaKey)
  const [lookup, storedProfile, discography] = await Promise.all([
    resolveMusicTargets(deps).then((targets) => deps.musicProvider.artist(targets, mediaKey, { includeAlbums: false })),
    deps.musicArtistProfilesRepo?.get(mediaKey),
    mbid && deps.artistAlbums ? deps.artistAlbums.read(mbid) : null,
  ])
  const { deezerIds: _deezerIds, wikidataId, albums: _albums, ...facts } = lookup
  const artist = { ...facts, albums: discography?.albums ?? [] }
  const photoUrl = discography?.photoUrl ?? null
  const freshProfile = storedProfile && storedProfile.expiresAt > now ? storedProfile : null

  const fromStored = (profile: typeof storedProfile) => ({
    ...artist,
    photoUrl: photoUrl ?? profile?.photoUrl ?? null,
    backgroundUrl: profile?.backgroundUrl ?? null,
    biography: profile?.biography ?? null,
  })

  if (freshProfile) return fromStored(freshProfile)
  const release = await claimMetadataRead(deps.dispatchLanesRepo, 'music-artist-profile')
  if (!release) return fromStored(storedProfile)
  try {
    const latest = deps.dispatchLanesRepo ? await deps.musicArtistProfilesRepo?.get(mediaKey) : storedProfile
    if (latest && latest.expiresAt > now) return fromStored(latest)
    if (deps.instanceSettingsRepo && (await metadataCooldownUntil(deps, Date.now())) !== null)
      return fromStored(storedProfile)
    const [wikipedia, fanart] = await Promise.all([
      addonSources(deps, 'wikipedia'),
      fanartTarget(deps).catch(() => null),
    ])
    const sources: ArtistProfileSources = wikipedia ?? {}
    let fanartFailed = false
    const [art, profile] = await Promise.all([
      fanart
        ? deps.metadataAddons.fanartArtist(fanart, artist.mbid).catch(async (error) => {
            fanartFailed = true
            if (deps.instanceSettingsRepo) await noteMetadataBusy(deps, error, now)
            return null
          })
        : null,
      deps.artistProfile.profile(sources, { wikidataId }),
    ])

    const backgroundUrl = art?.backgroundUrl ?? (fanartFailed ? (storedProfile?.backgroundUrl ?? null) : null)
    const fallbackPhotoUrl = art?.photoUrl ?? (fanartFailed ? (storedProfile?.photoUrl ?? null) : null)
    const biography = profile.biography
    const queriedProfile = Boolean(fanart) || Boolean(sources.wikidata && sources.wikipedia && wikidataId)
    const hasContent = Boolean(backgroundUrl || fallbackPhotoUrl || biography)

    if (deps.musicArtistProfilesRepo && queriedProfile && (hasContent || !fanartFailed)) {
      await deps.musicArtistProfilesRepo.save(
        {
          artistKey: artist.mediaKey,
          status: hasContent ? 'found' : 'missing',
          backgroundUrl,
          photoUrl: fallbackPhotoUrl,
          biography,
          checkedAt: now,
          expiresAt: now + (hasContent ? ARTIST_PROFILE_FOUND_TTL_MS : ARTIST_PROFILE_MISSING_RETRY_MS),
        },
        now,
      )
    }

    // Fill an existing negative artwork entry so Library › Artists can reuse the fanart.tv photo.
    if (!photoUrl && art?.photoUrl && deps.musicArtworkRepo) {
      const existing = (await deps.musicArtworkRepo.find([artist.mediaKey])).get(artist.mediaKey)
      if (existing?.status === 'missing') {
        await deps.musicArtworkRepo.save(
          [foundRecord(artist.mediaKey, { imageUrl: art.photoUrl, thumbnailUrl: art.photoUrl }, now)],
          now,
        )
      }
    }

    return {
      ...artist,
      photoUrl: photoUrl ?? fallbackPhotoUrl,
      backgroundUrl,
      biography,
    }
  } finally {
    await release()
  }
}
