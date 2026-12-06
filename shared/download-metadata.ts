import type { MusicDownloadQuality } from './types/acquisition'
import type { MediaKind } from './types/common'

const airkinoCategoryPrefix = 'airkino:'
// Categories written before the rename from ZME. Downloads in D1 are migrated, but tasks
// already labelled in external downloaders (such as ZPan) still carry this prefix.
const legacyCategoryPrefix = 'zme:'
export const DEFAULT_MUSIC_DOWNLOAD_QUALITY: MusicDownloadQuality = 'hires'

export function toAirkinoDownloadCategory(kind: MediaKind) {
  return `${airkinoCategoryPrefix}${kind === 'tv' ? 'series' : kind}`
}

export function normalizeAirkinoDownloadCategory(category: string | undefined) {
  if (category === 'movie' || category === 'tv') return toAirkinoDownloadCategory(category)
  return withCurrentPrefix(category)
}

function withCurrentPrefix<T extends string | null | undefined>(category: T): T | string {
  if (!category?.startsWith(legacyCategoryPrefix)) return category
  return `${airkinoCategoryPrefix}${category.slice(legacyCategoryPrefix.length)}`
}

export function parseAirkinoDownloadCategory(category: string | null | undefined): MediaKind | null {
  const normalized = withCurrentPrefix(category)
  if (!normalized?.startsWith(airkinoCategoryPrefix)) return null
  const kind = normalized.slice(airkinoCategoryPrefix.length)
  if (kind === 'series') return 'tv'
  return kind === 'movie' || kind === 'tv' ? kind : null
}

export type AirkinoDownloadResourceType = 'movie' | 'tv' | 'music' | 'ebook' | 'audiobook'

const airkinoDownloadResourceDirectories: Record<AirkinoDownloadResourceType, string> = {
  movie: 'Movies',
  tv: 'Series',
  music: 'Music',
  ebook: 'Ebooks',
  audiobook: 'Audiobooks',
}

export function parseAirkinoDownloadResourceType(
  category: string | null | undefined,
): AirkinoDownloadResourceType | null {
  const normalized = normalizeAirkinoDownloadCategory(category ?? undefined)
  if (!normalized?.startsWith(airkinoCategoryPrefix)) return null

  const value = normalized.slice(airkinoCategoryPrefix.length)
  if (value === 'series') return 'tv'
  if (value === 'movie' || value === 'tv' || value === 'music' || value === 'ebook' || value === 'audiobook') {
    return value
  }
  if (value === 'book:ebook') return 'ebook'
  if (value === 'book:audiobook') return 'audiobook'
  return null
}

export function getAirkinoDownloadResourceDirectory(category: string | null | undefined): string | null {
  const resourceType = parseAirkinoDownloadResourceType(category)
  return resourceType ? airkinoDownloadResourceDirectories[resourceType] : null
}

export function isValidDownloadSubdirectory(value: string): boolean {
  if (!value || value.length > 500 || value.startsWith('/') || value.endsWith('/')) return false
  return value.split('/').every((component) => {
    if (!component || component === '.' || component === '..' || component.length > 120) return false
    if (component !== component.trim() || component.endsWith('.')) return false
    if (/[\\:*?"<>|]/.test(component)) return false
    return [...component].every((character) => character.charCodeAt(0) >= 32)
  })
}

export interface MusicDownloadMetadata {
  title: string
  artists: string[]
  release: {
    title: string
    artists: string[]
    releaseDate: string | null
    discNumber: number | null
    trackNumber: number | null
  } | null
}

export function buildMusicDownloadSubdirectory(metadata: MusicDownloadMetadata): string {
  const artistCredit = metadata.release?.artists.length ? metadata.release.artists : metadata.artists
  const artist = sanitizeDownloadPathComponent(artistCredit.join(', '), 'Unknown Artist', 120)
  const releaseTitle = sanitizeDownloadPathComponent(metadata.release?.title ?? '', 'Unknown Release', 100)
  const year = releaseYear(metadata.release?.releaseDate ?? null)
  const release = year && !releaseTitle.endsWith(`(${year})`) ? `${releaseTitle} (${year})` : releaseTitle
  return `${artist}/${release}`
}

export function buildMusicDownloadFilename(metadata: MusicDownloadMetadata, extension: string): string {
  const position = trackPosition(metadata.release?.discNumber ?? null, metadata.release?.trackNumber ?? null)
  const trackArtist = metadata.artists.join(', ')
  const releaseArtist = metadata.release?.artists.join(', ') ?? ''
  const artistPrefix = trackArtist && releaseArtist && trackArtist !== releaseArtist ? `${trackArtist} - ` : ''
  const fallback = trackArtist ? `${trackArtist} - ${metadata.title}` : metadata.title
  const basename = sanitizeDownloadPathComponent(
    position ? `${position} ${artistPrefix}${metadata.title}` : fallback,
    'track',
    180,
  )
  const safeExtension = sanitizeDownloadPathComponent(extension.toLowerCase(), 'mp3', 10)
  return `${basename}.${safeExtension}`
}

function releaseYear(value: string | null): string | null {
  const match = value?.match(/^(\d{4})/)
  return match?.[1] ?? null
}

function trackPosition(discNumber: number | null, trackNumber: number | null): string | null {
  if (!trackNumber || trackNumber < 1) return null
  const disc = discNumber && discNumber > 0 ? discNumber : 1
  return `${String(disc).padStart(2, '0')}-${String(trackNumber).padStart(2, '0')}`
}

export function sanitizeDownloadPathComponent(value: string, fallback: string, maxLength: number): string {
  const normalized = [...value.replace(/[\\/:*?"<>|]/g, '_')]
    .map((character) => (character.charCodeAt(0) < 32 ? '_' : character))
    .join('')
    .trim()
  const sanitized = [...normalized]
    .slice(0, maxLength)
    .join('')
    .replace(/[. ]+$/, '')
  return sanitized || fallback
}
