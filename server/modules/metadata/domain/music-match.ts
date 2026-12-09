import { musicNameKey, sameMusicName } from '@shared/music-names'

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

export interface SourceSong {
  title: string
  artists: string[]
  durationMs: number | null
}

export function matchSourceSong<T extends SourceSong>(
  recording: { title: string; artists: string[]; lengthMs: number | null; disambiguation?: string | null },
  songs: readonly T[],
): T | null {
  const marks = versionMarks(recording.title, recording.disambiguation ?? null)
  const title = musicNameKey(recording.title)
  return (
    songs.find(
      (song) =>
        title !== '' &&
        title === musicNameKey(song.title) &&
        song.artists.some((artist) => recording.artists.some((credited) => sameMusicName(artist, credited))) &&
        (song.durationMs === null ||
          recording.lengthMs === null ||
          Math.abs(song.durationMs - recording.lengthMs) <= LENGTH_TOLERANCE_MS) &&
        versionMarks(song.title) === marks,
    ) ?? null
  )
}
