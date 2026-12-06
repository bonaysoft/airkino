import { describe, expect, it } from 'vitest'
import {
  isVideoFile,
  pieceSize,
  pieceSlices,
  requestedRange,
  type StreamLayout,
  streamContentType,
} from './download-stream'

const layout: StreamLayout = {
  pieceLength: 16,
  pieceCount: 5,
  totalLength: 70,
  files: [
    { fileIdx: 0, path: 'poster.jpg', offset: 0, length: 10 },
    { fileIdx: 1, path: 'Sintel.mp4', offset: 10, length: 60 },
  ],
}
const film = layout.files[1] as StreamLayout['files'][number]

describe('stream ranges', () => {
  it('reads the range a Range header asks for, clamped to the file', () => {
    expect(requestedRange(undefined, 60)).toEqual({ start: 0, end: 59 })
    expect(requestedRange('bytes=20-45', 60)).toEqual({ start: 20, end: 45 })
    expect(requestedRange('bytes=20-', 60)).toEqual({ start: 20, end: 59 })
    expect(requestedRange('bytes=50-99', 60)).toEqual({ start: 50, end: 59 })
    expect(requestedRange('bytes=-5', 60)).toEqual({ start: 55, end: 59 })
    expect(requestedRange('bytes=-500', 60)).toEqual({ start: 0, end: 59 })
  })

  it('refuses a range the file cannot satisfy', () => {
    expect(requestedRange('bytes=60-', 60)).toBeNull()
    expect(requestedRange('bytes=30-20', 60)).toBeNull()
    expect(requestedRange('bytes=-', 60)).toBeNull()
    expect(requestedRange('bytes=1-2,4-5', 60)).toBeNull()
    expect(requestedRange('items=0-1', 60)).toBeNull()
    expect(requestedRange(undefined, 0)).toBeNull()
  })

  it('sizes the last piece by what is left of the torrent', () => {
    expect(pieceSize(layout, 0)).toBe(16)
    expect(pieceSize(layout, 4)).toBe(6)
    expect(pieceSize(layout, 5)).toBe(0)
    expect(pieceSize(layout, -1)).toBe(0)
  })

  it('splits a file range into the runs each piece holds', () => {
    expect(pieceSlices(layout, film, { start: 20, end: 45 })).toEqual([
      { piece: 1, offset: 14, length: 2 },
      { piece: 2, offset: 0, length: 16 },
      { piece: 3, offset: 0, length: 8 },
    ])
    expect(pieceSlices(layout, film, { start: 0, end: 59 })).toEqual([
      { piece: 0, offset: 10, length: 6 },
      { piece: 1, offset: 0, length: 16 },
      { piece: 2, offset: 0, length: 16 },
      { piece: 3, offset: 0, length: 16 },
      { piece: 4, offset: 0, length: 6 },
    ])
  })

  it('serves video files by their extension', () => {
    expect(streamContentType('Sintel/Sintel.mp4')).toBe('video/mp4')
    expect(streamContentType('Show.S01E01.MKV')).toBe('video/x-matroska')
    expect(streamContentType('poster.jpg')).toBe('application/octet-stream')
    expect(isVideoFile('a.webm')).toBe(true)
    expect(isVideoFile('subs.srt')).toBe(false)
  })
})
