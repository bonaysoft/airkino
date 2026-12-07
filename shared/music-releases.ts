import type { MusicArtistRelease } from './types/metadata'

export const ARTIST_RELEASE_KINDS = [
  'album',
  'single-ep',
  'compilation',
  'live',
  'soundtrack',
  'other',
  'appears-on',
] as const
export type ArtistReleaseKind = (typeof ARTIST_RELEASE_KINDS)[number]

type ReleaseFacts = Pick<MusicArtistRelease, 'primaryType' | 'secondaryTypes' | 'appearance'>

export function artistReleaseKind(release: ReleaseFacts): ArtistReleaseKind {
  if (release.appearance) return 'appears-on'
  const secondary = new Set(release.secondaryTypes.map((type) => type.toLowerCase()))
  if (secondary.has('compilation')) return 'compilation'
  if (secondary.has('live')) return 'live'
  if (secondary.has('soundtrack')) return 'soundtrack'
  if (secondary.size > 0) return 'other'
  const primary = release.primaryType?.toLowerCase()
  if (primary === 'album') return 'album'
  if (primary === 'single' || primary === 'ep') return 'single-ep'
  return 'other'
}

export function isStudioAlbumOrEp(release: ReleaseFacts): boolean {
  const primary = release.primaryType?.toLowerCase()
  return !release.appearance && release.secondaryTypes.length === 0 && (primary === 'album' || primary === 'ep')
}
