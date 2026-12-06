import { musicNameKey, sameMusicName } from '@shared/music-names'

/** A song from a music connector, as it is looked up on MusicBrainz. */
export interface SongToMatch {
  title: string
  artists: string[]
  durationMs: number | null
  /** The connector's album name, which picks the album when MusicBrainz has the song on several. */
  albumTitle: string | null
}

/** A MusicBrainz recording a search returned, with the albums it is on. */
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

/** How far two lengths of the same song may differ, as different encodes of one recording do. */
const LENGTH_TOLERANCE_MS = 5_000

/**
 * Words that make a different version of a song. A song and a recording are the same only when
 * they carry the same ones, so a live take is never filed as the studio track.
 */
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

/** The album a matched recording is filed under: the connector's album when MusicBrainz has it, else its earliest studio album. */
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

/**
 * The MusicBrainz recording a connector's song is, and the album it is filed under, or null when
 * no candidate has the same title, an artist in common, a length within five seconds and the same
 * version marks. Candidates come in MusicBrainz's order of relevance; one on the connector's
 * album wins over the rest.
 */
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

/** A song a music connector offers, as its search returns it. */
export interface SourceSong {
  title: string
  artists: string[]
  durationMs: number | null
}

/**
 * The connector song that is this MusicBrainz recording, or null: the first, in the connector's
 * order, with the same title, an artist in common, a length within five seconds and the same
 * version marks. The same rules as matching a connector song to MusicBrainz, the other way round.
 */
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
