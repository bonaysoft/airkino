import type { MusicArtistRelease } from './types/metadata'

/** The kinds an artist's discography is grouped by, in the order an artist page lists them. */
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

/**
 * Where a release group of an artist belongs, from MusicBrainz's types: one led by another artist
 * is an appearance, then a secondary type decides (compilation, live, soundtrack, else remixes and
 * more), then the primary type (an album, a single or an EP, else more).
 */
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

/** The artist's own studio album or EP: what following an artist counts and requests. */
export function isStudioAlbumOrEp(release: ReleaseFacts): boolean {
  const primary = release.primaryType?.toLowerCase()
  return !release.appearance && release.secondaryTypes.length === 0 && (primary === 'album' || primary === 'ep')
}
