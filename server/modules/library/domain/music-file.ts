// Placing an archived audio file on its album's track list (R16, IA D5). An album request
// downloads a release; each audio file it brings is matched to a track of the MusicBrainz
// album by its name, and by its number when the name says nothing.

const AUDIO_EXTENSIONS = new Set(['flac', 'mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wav', 'alac', 'ape', 'wv', 'dsf'])

/** A track of the album the file is matched against. */
export interface AlbumTrack {
  discNumber: number
  trackNumber: number
  title: string
  recordingKey: string | null
  durationMs: number | null
}

/** Where an audio file sits on its album. */
export interface MusicFilePlacement {
  discNumber: number
  trackNumber: number | null
  title: string
  recordingKey: string | null
  durationMs: number | null
  format: string
}

/** A lossless file's resolution, as its release names it: `24bit-96kHz`, `16-44.1`. */
export interface AudioResolution {
  bitDepth: number | null
  sampleRateHz: number | null
}

/** Formats whose files carry a bit depth and sample rate worth naming (not lossy codecs). */
const LOSSLESS_FORMATS = new Set(['flac', 'alac', 'm4a', 'wav', 'ape', 'wv', 'dsf'])

const BIT_DEPTH = '(16|24|32)'
const SAMPLE_RATE_KHZ = '(44\\.1|48|88\\.2|96|176\\.4|192|352\\.8|384)'
const PAIR = new RegExp(
  `(?<![\\d.])${BIT_DEPTH}[\\s_]*(?:bits?)?[\\s_]*[-/][\\s_]*${SAMPLE_RATE_KHZ}(?:[\\s_]*khz)?(?![\\d.])`,
  'i',
)
const BITS = new RegExp(`(?<![\\d.])${BIT_DEPTH}[\\s_-]?bits?(?![a-z])`, 'i')
const RATE = new RegExp(`(?<![\\d.])${SAMPLE_RATE_KHZ}[\\s_-]?khz(?![a-z])`, 'i')

/**
 * The bit depth and sample rate a lossless file's release names, read from the release title
 * and then the file's folders. A lossy file, or one whose release names neither, has none.
 */
export function readAudioResolution(format: string, ...names: Array<string | null>): AudioResolution {
  const none = { bitDepth: null, sampleRateHz: null }
  if (!LOSSLESS_FORMATS.has(format)) return none
  for (const name of names) {
    if (!name) continue
    const pair = name.match(PAIR)
    if (pair) return { bitDepth: Number(pair[1]), sampleRateHz: toHz(pair[2]) }
    const bits = name.match(BITS)
    const rate = name.match(RATE)
    if (bits || rate) {
      return { bitDepth: bits ? Number(bits[1]) : null, sampleRateHz: rate ? toHz(rate[1]) : null }
    }
  }
  return none
}

function toHz(khz: string): number {
  return Math.round(Number(khz) * 1000)
}

export function isAudioFile(fileName: string, contentType: string | null): boolean {
  if (contentType?.startsWith('audio/')) return true
  return AUDIO_EXTENSIONS.has(extensionOf(fileName))
}

/** The file's format as players name it: its extension, in lower case. */
export function audioFormat(fileName: string): string {
  return extensionOf(fileName) || 'audio'
}

/**
 * The disc and track a file's path names: `1-03 Title`, `103 Title` with a disc folder,
 * `CD2/03 - Title`, `03. Title`, `Artist - 03 - Title` or `Track 03`.
 */
export function readTrackPosition(path: string): { discNumber: number | null; trackNumber: number } | null {
  const segments = path.replaceAll('\\', '/').split('/')
  const name = stem(segments.at(-1) ?? '')
  const folderDisc = segments
    .slice(0, -1)
    .reverse()
    .map((part) => part.match(/(?:^|[\s._-])(?:cd|disc|disk)[\s._-]*(\d{1,2})(?!\d)/i))
    .find(Boolean)
  const disc = folderDisc ? Number(folderDisc[1]) : null
  const discTrack = name.match(/^(\d{1,2})[-.](\d{1,3})(?!\d)/)
  if (discTrack) return { discNumber: Number(discTrack[1]), trackNumber: Number(discTrack[2]) }
  const leading = name.match(/^(?:track[\s._-]*)?(\d{1,3})(?!\d)/i)
  if (leading) return { discNumber: disc, trackNumber: Number(leading[1]) }
  const inner = name.match(/\s-\s(\d{1,3})(?:\s*[-.]\s*|\s+)\S/)
  if (inner) return { discNumber: disc, trackNumber: Number(inner[1]) }
  return null
}

/** The track's own name in a file name, without its number, artist prefix or extension. */
export function readTrackTitle(fileName: string): string {
  const name = stem(fileName.replaceAll('\\', '/').split('/').at(-1) ?? '')
    .replace(/_/g, ' ')
    .trim()
  const numbered = name.match(/^(?:track[\s.-]*)?(?:\d{1,2}[-.])?\d{1,3}(?:\s*[-.)]\s*|\s+)(.+)$/i)
  if (numbered) return numbered[1].trim()
  const inner = name.match(/\s-\s\d{1,3}(?:\s*[-.]\s*|\s+)(.+)$/)
  if (inner) return inner[1].trim()
  return name
}

/**
 * Matches a file to one of the album's tracks: by its title first (so a file numbered
 * differently from the edition still finds its track), then by its disc and number.
 * A file that matches nothing keeps its own name and number.
 */
export function placeAudioFile(path: string, tracks: readonly AlbumTrack[]): MusicFilePlacement {
  const fileName = path.replaceAll('\\', '/').split('/').at(-1) ?? path
  const position = readTrackPosition(path)
  const title = readTrackTitle(fileName)
  const wanted = normalize(title)
  const discs = new Set(tracks.map((track) => track.discNumber))
  const byTitle = wanted
    ? (tracks.find((track) => normalize(track.title) === wanted) ??
      (wanted.length >= 4
        ? tracks.find((track) => {
            const name = normalize(track.title)
            return name.length >= 4 && (wanted.includes(name) || name.includes(wanted))
          })
        : undefined))
    : undefined
  const byNumber = position
    ? tracks.find(
        (track) =>
          track.trackNumber === position.trackNumber &&
          (position.discNumber === null
            ? discs.size === 1 || track.discNumber === 1
            : track.discNumber === position.discNumber),
      )
    : undefined
  const track = byTitle ?? byNumber
  const format = audioFormat(fileName)
  if (track) {
    return {
      discNumber: track.discNumber,
      trackNumber: track.trackNumber,
      title: track.title,
      recordingKey: track.recordingKey,
      durationMs: track.durationMs,
      format,
    }
  }
  return {
    discNumber: position?.discNumber ?? 1,
    trackNumber: position?.trackNumber ?? null,
    title: title || fileName,
    recordingKey: null,
    durationMs: null,
    format,
  }
}

function normalize(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[\p{P}\p{S}\s]+/gu, '')
}

function stem(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(0, dot) : name
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}
