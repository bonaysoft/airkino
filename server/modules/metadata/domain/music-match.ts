import { musicNameKey, sameMusicName } from '@shared/music-names'

export interface SongToMatch {
  title: string
  artists: string[]
  durationMs: number | null
  albumTitle: string | null
}

export interface RecordingCandidate {
  mbid: string
  title: string
  disambiguation: string | null
  artists: string[]
  lengthMs: number | null
  releases: Array<{
    releaseGroupMbid: string
    title: string
    primaryType: string | null
    secondaryTypes: string[]
    status: string | null
    date: string | null
  }>
}

export interface RecordingMatch {
  recordingMbid: string
  releaseGroupMbid: string
}

const LENGTH_TOLERANCE_MS = 5_000

const VERSION_MARKS: Array<[string, RegExp]> = [
  ['live', /\blive\b|现场|現場|演唱会|演唱會/iu],
  ['instrumental', /\binstrumental\b|\boff ?vocal\b|伴奏|纯音乐|純音樂/iu],
  ['remix', /\bremix\b|混音/iu],
  ['acoustic', /\bacoustic\b|\bunplugged\b|不插电|不插電/iu],
  ['demo', /\bdemo\b|小样|小樣/iu],
  ['karaoke', /\bkaraoke\b|\bktv\b/iu],
  ['cover', /\bcover\b|翻唱/iu],
]

function versionMarks(...texts: Array<string | null>): string {
  const text = texts.filter(Boolean).join(' ')
  return VERSION_MARKS.flatMap(([mark, pattern]) => (pattern.test(text) ? [mark] : [])).join(',')
}

function sameTitle(song: SongToMatch, candidate: RecordingCandidate): boolean {
  const key = musicNameKey(song.title)
  return key !== '' && key === musicNameKey(candidate.title)
}

function sameArtist(song: SongToMatch, candidate: RecordingCandidate): boolean {
  return song.artists.some((artist) => candidate.artists.some((credited) => sameMusicName(artist, credited)))
}

function sameLength(song: SongToMatch, candidate: RecordingCandidate): boolean {
  if (song.durationMs === null || candidate.lengthMs === null) return true
  return Math.abs(song.durationMs - candidate.lengthMs) <= LENGTH_TOLERANCE_MS
}

function onAlbumNamed(candidate: RecordingCandidate, albumTitle: string | null): boolean {
  return candidate.releases.some((release) => sameMusicName(release.title, albumTitle))
}

const TYPE_RANK: Record<string, number> = { album: 0, ep: 1, single: 2 }

export function pickAlbum(candidate: RecordingCandidate, albumTitle: string | null): string | null {
  const official = candidate.releases.filter(
    (release) => !release.status || release.status.toLowerCase() === 'official',
  )
  const releases = official.length > 0 ? official : candidate.releases
  const named = releases.find((release) => sameMusicName(release.title, albumTitle))
  if (named) return named.releaseGroupMbid
  const ranked = [...releases].sort(
    (a, b) =>
      (a.secondaryTypes.length > 0 ? 1 : 0) - (b.secondaryTypes.length > 0 ? 1 : 0) ||
      (TYPE_RANK[a.primaryType?.toLowerCase() ?? ''] ?? 3) - (TYPE_RANK[b.primaryType?.toLowerCase() ?? ''] ?? 3) ||
      (a.date || '9999').localeCompare(b.date || '9999'),
  )
  return ranked[0]?.releaseGroupMbid ?? null
}

export function matchRecording(song: SongToMatch, candidates: readonly RecordingCandidate[]): RecordingMatch | null {
  const marks = versionMarks(song.title)
  const fitting = candidates.filter(
    (candidate) =>
      candidate.releases.length > 0 &&
      sameTitle(song, candidate) &&
      sameArtist(song, candidate) &&
      sameLength(song, candidate) &&
      versionMarks(candidate.title, candidate.disambiguation) === marks,
  )
  const best = fitting.find((candidate) => onAlbumNamed(candidate, song.albumTitle)) ?? fitting[0]
  if (!best) return null
  const releaseGroupMbid = pickAlbum(best, song.albumTitle)
  return releaseGroupMbid ? { recordingMbid: best.mbid, releaseGroupMbid } : null
}

export interface SourceSong {
  title: string
  artists: string[]
  durationMs: number | null
}

export function matchSourceSong<T extends SourceSong>(
  recording: { title: string; artists: string[]; lengthMs: number | null; disambiguation?: string | null },
  songs: readonly T[],
): T | null {
  const candidate: RecordingCandidate = {
    mbid: '',
    title: recording.title,
    disambiguation: recording.disambiguation ?? null,
    artists: recording.artists,
    lengthMs: recording.lengthMs,
    releases: [],
  }
  const marks = versionMarks(recording.title, recording.disambiguation ?? null)
  return (
    songs.find((song) => {
      const asked: SongToMatch = {
        title: song.title,
        artists: song.artists,
        durationMs: song.durationMs,
        albumTitle: null,
      }
      return (
        sameTitle(asked, candidate) &&
        sameArtist(asked, candidate) &&
        sameLength(asked, candidate) &&
        versionMarks(song.title) === marks
      )
    }) ?? null
  )
}
