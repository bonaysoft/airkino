import type { MusicArtistDetails } from '@shared/types'
import type { Deps } from './deps'
import { resolveMusicTargets } from './media-sources'
import { fanartTarget } from './metadata'
import { addonSources } from './metadata-addon-state'
import { metadataCooldownUntil, noteMetadataBusy } from './metadata-cooldown'
import { claimMetadataRead } from './metadata-read-lease'
import { findArtistArtwork, foundRecord } from './music-artwork'
import type { ArtistProfileSources } from './ports'

export const ARTIST_PROFILE_FOUND_TTL_MS = 30 * 24 * 60 * 60 * 1000
export const ARTIST_PROFILE_MISSING_RETRY_MS = 7 * 24 * 60 * 60 * 1000

/**
 * A MusicBrainz artist with their photo (Deezer's, as everywhere else an artist is shown; fanart.tv's
 * only when Deezer has none), fanart.tv's wide background, and a Wikipedia biography read through
 * AirMeta's Wikidata and Wikipedia mirrors. Resolved artwork and profiles are kept in D1 so repeat
 * views make no artwork/profile reads to AirMeta; what cannot be read is left out.
 */
export async function getMusicArtistPage(deps: Deps, mediaKey: string, now = Date.now()): Promise<MusicArtistDetails> {
  const [lookup, storedProfile] = await Promise.all([
    resolveMusicTargets(deps).then((targets) => deps.musicProvider.artist(targets, mediaKey)),
    deps.musicArtistProfilesRepo ? deps.musicArtistProfilesRepo.get(mediaKey) : null,
  ])
  const { deezerIds, wikidataId, ...artist } = lookup
  const freshProfile = storedProfile && storedProfile.expiresAt > now ? storedProfile : null

  const fromStored = async (profile: typeof storedProfile) => {
    const photos = await findArtistArtwork(deps, [{ key: artist.mediaKey, name: artist.name, deezerIds }], { now })
    return {
      ...artist,
      photoUrl: photos.get(artist.mediaKey)?.imageUrl ?? profile?.photoUrl ?? null,
      backgroundUrl: profile?.backgroundUrl ?? null,
      biography: profile?.biography ?? null,
    }
  }

  if (freshProfile) return fromStored(freshProfile)
  const release = await claimMetadataRead(deps.dispatchLanesRepo, 'music-artist-profile')
  if (!release)
    return {
      ...artist,
      photoUrl: storedProfile?.photoUrl ?? null,
      backgroundUrl: storedProfile?.backgroundUrl ?? null,
      biography: storedProfile?.biography ?? null,
    }
  try {
    const latest = deps.dispatchLanesRepo ? await deps.musicArtistProfilesRepo?.get(mediaKey) : storedProfile
    if (latest && latest.expiresAt > now) return await fromStored(latest)
    if (deps.instanceSettingsRepo && (await metadataCooldownUntil(deps, Date.now())) !== null)
      return await fromStored(storedProfile)
    const [wikipedia, fanart, photos] = await Promise.all([
      addonSources(deps, 'wikipedia'),
      fanartTarget(deps).catch(() => null),
      findArtistArtwork(deps, [{ key: artist.mediaKey, name: artist.name, deezerIds }], { now }),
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

    // If Deezer definitively had no photo and fanart.tv gave one, keep it in music_artworks too so
    // Library › Artists shares the resolved photo without querying fanart.tv again.
    if (!photos.has(artist.mediaKey) && art?.photoUrl && deps.musicArtworkRepo) {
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
      photoUrl: photos.get(artist.mediaKey)?.imageUrl ?? fallbackPhotoUrl,
      backgroundUrl,
      biography,
    }
  } finally {
    await release()
  }
}
