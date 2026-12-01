// Streaming a torrent file while it downloads: how a player's byte range maps
// onto the torrent's pieces.

/** A file of the torrent, at its position in the info dictionary (padding files included). */
export interface StreamFile {
  fileIdx: number
  path: string
  /** Where the file starts in the torrent's concatenated bytes. */
  offset: number
  length: number
}

/** The piece layout of a torrent being downloaded, as its agent reported it. */
export interface StreamLayout {
  pieceLength: number
  pieceCount: number
  totalLength: number
  files: StreamFile[]
}

export interface ByteRange {
  start: number
  end: number
}

/**
 * The range a `Range` header asks for, clamped to the file: the whole file
 * without a header, `null` for a header the file cannot satisfy.
 */
export function requestedRange(header: string | undefined, size: number): ByteRange | null {
  if (size <= 0) return null
  if (!header) return { start: 0, end: size - 1 }
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match || (match[1] === '' && match[2] === '')) return null
  let start: number
  let end = size - 1
  if (match[1] === '') {
    start = Math.max(0, size - Number(match[2]))
  } else {
    start = Number(match[1])
    if (match[2] !== '') end = Math.min(end, Number(match[2]))
  }
  if (start > end || start >= size) return null
  return { start, end }
}

export function pieceSize(layout: StreamLayout, piece: number): number {
  if (piece < 0 || piece >= layout.pieceCount) return 0
  if (piece < layout.pieceCount - 1) return layout.pieceLength
  return layout.totalLength - piece * layout.pieceLength
}

/** One run of a file's bytes held by a single piece. */
export interface PieceSlice {
  piece: number
  /** Offset of the run inside the piece. */
  offset: number
  length: number
}

/** The piece slices that hold bytes [range.start, range.end] of the file, in order. */
export function pieceSlices(layout: StreamLayout, file: StreamFile, range: ByteRange): PieceSlice[] {
  const slices: PieceSlice[] = []
  let position = file.offset + range.start
  const last = file.offset + range.end
  while (position <= last) {
    const piece = Math.floor(position / layout.pieceLength)
    const pieceStart = piece * layout.pieceLength
    const pieceEnd = pieceStart + pieceSize(layout, piece) - 1
    const end = Math.min(pieceEnd, last)
    slices.push({ piece, offset: position - pieceStart, length: end - position + 1 })
    position = end + 1
  }
  return slices
}

const VIDEO_TYPES: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  ts: 'video/mp2t',
}

/** The media type a file is served as, from its extension. */
export function streamContentType(path: string): string {
  const extension = path.split('.').pop()?.toLowerCase() ?? ''
  return VIDEO_TYPES[extension] ?? 'application/octet-stream'
}

export function isVideoFile(path: string): boolean {
  return streamContentType(path).startsWith('video/')
}
