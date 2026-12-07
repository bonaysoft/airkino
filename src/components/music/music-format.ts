import { isMusicBrainzId, parseMediaKey } from '@shared/media-key'
import type { MusicChartItem } from '@shared/types/metadata'

function mbidOf(key: string, type: string): string | null {
  if (isMusicBrainzId(key)) return key
  const parts = parseMediaKey(key)
  return parts?.provider === 'musicbrainz' && parts.resourceType === type && isMusicBrainzId(parts.id) ? parts.id : null
}

export function albumPath(key: string): string {
  const edition = mbidOf(key, 'release')
  if (edition && !isMusicBrainzId(key)) return `/music/editions/${edition}`
  return `/music/albums/${mbidOf(key, 'release-group') ?? encodeURIComponent(key)}`
}

export function songPath(recordingKey: string | null | undefined): string | null {
  const mbid = recordingKey ? mbidOf(recordingKey, 'recording') : null
  return mbid ? `/music/songs/${mbid}` : null
}

export function artistPath(artistKey: string): string {
  return `/music/artists/${mbidOf(artistKey, 'artist') ?? encodeURIComponent(artistKey)}`
}

const CHART_PAGES = { track: 'songs', album: 'albums', artist: 'artists' } as const

export function chartItemPath(item: Pick<MusicChartItem, 'resourceType' | 'pageKey'>): string {
  const parts = parseMediaKey(item.pageKey)
  const section = CHART_PAGES[item.resourceType]
  if (parts?.provider === 'musicbrainz' && isMusicBrainzId(parts.id)) return `/music/${section}/${parts.id}`
  return `/music/${section}/${parts ? `${parts.provider}-${encodeURIComponent(parts.id)}` : encodeURIComponent(item.pageKey)}`
}

export function albumSaveKey(pageKey: string): string | null {
  const parts = parseMediaKey(pageKey)
  return parts?.provider === 'musicbrainz' && parts.resourceType === 'release-group' ? pageKey : null
}

export function formatClock(seconds: number): string {
  const whole = Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : 0
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

export function totalMinutes(durationMs: number): number {
  return Math.round(durationMs / 60_000)
}

export function formatLabel(format: string): string {
  return format.toUpperCase()
}

export function resolutionLabel(track: { bitDepth: number | null; sampleRateHz: number | null }): string | null {
  const parts = [
    track.bitDepth ? `${track.bitDepth}-bit` : null,
    track.sampleRateHz ? `${Number((track.sampleRateHz / 1000).toFixed(1))} kHz` : null,
  ].filter(Boolean)
  return parts.length > 0 ? parts.join(' / ') : null
}

export function albumQualityLabel(
  formats: readonly string[],
  tracks: ReadonlyArray<{ bitDepth: number | null; sampleRateHz: number | null }>,
): string | null {
  const counts = new Map<string, number>()
  for (const track of tracks) {
    const label = resolutionLabel(track)
    if (label) counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  const resolution = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
  const label = [formats.map(formatLabel).join(' / '), resolution].filter(Boolean).join(' ')
  return label || null
}
