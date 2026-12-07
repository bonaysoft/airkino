export interface StreamFile {
  fileIdx: number
  path: string
  offset: number
  length: number
}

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

export interface PieceSlice {
  piece: number
  offset: number
  length: number
}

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

export { isVideoFile, streamContentType } from '@server/kernel/domain/stream-file'
