import { describe, expect, it } from 'vitest'
import { groupVersions, locationRank, readFileTech, sameContent, type VersionFile } from './media-version'

describe('file tech', () => {
  it('reads the container and codecs a release name states [spec: title/file-tech]', () => {
    expect(readFileTech('Dune.Part.Two.2024.2160p.BluRay.REMUX.HEVC.DV.TrueHD.Atmos.7.1-FGT.mkv')).toEqual({
      container: 'mkv',
      videoCodec: 'hevc',
      audioCodec: 'truehd',
      audioChannels: '7.1',
      hdr: 'dv',
      bitDepth: null,
    })
    expect(readFileTech('Perfect Days 2023 1080p WEB-DL H.264 AAC2.0.mp4')).toEqual({
      container: 'mp4',
      videoCodec: 'h264',
      audioCodec: 'aac',
      audioChannels: '2.0',
      hdr: null,
      bitDepth: null,
    })
    expect(readFileTech('Show.S01E02.1080p.WEB.x265.10bit.HDR10.DDP5.1.mkv')).toMatchObject({
      videoCodec: 'hevc',
      audioCodec: 'eac3',
      audioChannels: '5.1',
      hdr: 'hdr10',
      bitDepth: 10,
    })
    expect(readFileTech('Film.2019.HDR10+.AV1.Opus.webm')).toMatchObject({
      container: 'webm',
      videoCodec: 'av1',
      audioCodec: 'opus',
      hdr: 'hdr10+',
    })
    expect(readFileTech('Old.Film.DVDRip.XviD.AC3.avi')).toMatchObject({ container: 'avi', audioCodec: 'ac3' })
    expect(readFileTech('Film 1080p BluRay DTS-HD MA 5.1 x264.m4v')).toMatchObject({
      container: 'mp4',
      videoCodec: 'h264',
      audioCodec: 'dts-hd',
      audioChannels: '5.1',
    })
    expect(readFileTech('Film.1080p.BluRay.DTS.x264.mkv').audioCodec).toBe('dts')
    expect(readFileTech('Film.1080p.BluRay.DD5.1.x264.mkv').audioCodec).toBe('ac3')
    expect(readFileTech('Film.HLG.VP9.FLAC.mkv')).toMatchObject({ hdr: 'hlg', videoCodec: 'vp9', audioCodec: 'flac' })
    expect(readFileTech('Film.VC-1.MPEG-2.ts')).toMatchObject({ container: 'ts', videoCodec: 'vc1' })
    expect(readFileTech('Film.Dolby.Vision.2160p.mkv').hdr).toBe('dv')
  })

  it('names nothing a file name does not say', () => {
    expect(readFileTech('Fight Club 2160p 2001 Edition.nfo')).toEqual({
      container: null,
      videoCodec: null,
      audioCodec: null,
      audioChannels: null,
      hdr: null,
      bitDepth: null,
    })
    expect(readFileTech('Ocean’s 11 2001 1080p.mkv').audioChannels).toBeNull()
  })
})

describe('versions', () => {
  const file = (overrides: Partial<VersionFile>): VersionFile => ({
    id: 'a',
    fileName: 'Dune 2160p REMUX.mkv',
    sizeBytes: 900,
    quality: { resolution: '2160p', source: 'remux' },
    infoHash: null,
    fileIdx: null,
    ...overrides,
  })

  it('treats files of one size and name, or one torrent file, as the same content [spec: title/versions-and-locations]', () => {
    expect(sameContent(file({}), file({ id: 'b' }))).toBe(true)
    expect(sameContent(file({}), file({ id: 'b', fileName: 'DUNE 2160P REMUX.MKV' }))).toBe(true)
    expect(sameContent(file({}), file({ id: 'b', sizeBytes: 901 }))).toBe(false)
    expect(sameContent(file({}), file({ id: 'b', fileName: 'Dune Extended 2160p REMUX.mkv' }))).toBe(false)
    expect(
      sameContent(
        file({ infoHash: 'ABC', fileIdx: 1 }),
        file({ id: 'b', infoHash: 'abc', fileIdx: 1, fileName: 'renamed.mkv' }),
      ),
    ).toBe(true)
    expect(sameContent(file({ infoHash: 'abc', fileIdx: 1 }), file({ id: 'b', infoHash: 'def', fileIdx: 1 }))).toBe(
      false,
    )
  })

  it('groups copies into versions, best quality first', () => {
    const groups = groupVersions([
      file({
        id: 'web',
        fileName: 'Dune 1080p WEB-DL.mp4',
        sizeBytes: 300,
        quality: { resolution: '1080p', source: 'webdl' },
      }),
      file({ id: 'remux-1' }),
      file({ id: 'remux-2' }),
    ])
    expect(groups.map((group) => group.map((member) => member.id))).toEqual([['remux-1', 'remux-2'], ['web']])
  })

  it('ranks storages online, unknown, offline', () => {
    expect([locationRank('offline'), locationRank('unknown'), locationRank('online')]).toEqual([2, 1, 0])
  })
})
