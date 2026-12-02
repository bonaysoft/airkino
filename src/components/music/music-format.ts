/** The album page of a MusicBrainz album or edition. */
export function albumPath(mediaKey: string): string {
  return `/music/${encodeURIComponent(mediaKey)}`
}

/** The artist page of a MusicBrainz artist (`musicbrainz:artist:<mbid>`). */
export function artistPath(artistKey: string): string {
  return `/music/artists/${encodeURIComponent(artistKey)}`
}

/** A track's length as `m:ss`. */
export function formatClock(seconds: number): string {
  const whole = Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : 0
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

/** An album's length in whole minutes. */
export function totalMinutes(durationMs: number): number {
  return Math.round(durationMs / 60_000)
}

/** A file format as a quality label: `flac` → `FLAC`. */
export function formatLabel(format: string): string {
  return format.toUpperCase()
}

/** A lossless file's resolution as a label: `16-bit / 44.1 kHz`; null when it is unknown. */
export function resolutionLabel(track: { bitDepth: number | null; sampleRateHz: number | null }): string | null {
  const parts = [
    track.bitDepth ? `${track.bitDepth}-bit` : null,
    track.sampleRateHz ? `${Number((track.sampleRateHz / 1000).toFixed(1))} kHz` : null,
  ].filter(Boolean)
  return parts.length > 0 ? parts.join(' / ') : null
}

/**
 * An album's quality: its formats, then the resolution most of its tracks share, as in
 * `FLAC 16-bit / 44.1 kHz`.
 */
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
