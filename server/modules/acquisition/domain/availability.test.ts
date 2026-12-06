import { describe, expect, it } from 'vitest'
import {
  availabilityState,
  compareFileQuality,
  downloadEpisodes,
  downloadHoldsSeason,
  downloadProgress,
  isStreamableNow,
  mayOpenDownload,
} from './availability'

describe('availability state', () => {
  it('takes the most advanced fact: files, then a download, then an open request [spec: availability/title-state]', () => {
    expect(availabilityState({ hasFiles: true, downloading: true, requestStatuses: ['pending'] })).toBe('available')
    expect(availabilityState({ hasFiles: false, downloading: true, requestStatuses: ['pending'] })).toBe('downloading')
    expect(availabilityState({ hasFiles: false, downloading: false, requestStatuses: ['pending'] })).toBe('requested')
    expect(availabilityState({ hasFiles: false, downloading: false, requestStatuses: ['approved'] })).toBe('requested')
  })

  it('does not count a closed request as requested', () => {
    expect(availabilityState({ hasFiles: false, downloading: false, requestStatuses: ['rejected'] })).toBe('none')
    expect(availabilityState({ hasFiles: false, downloading: false, requestStatuses: ['completed'] })).toBe('none')
    expect(availabilityState({ hasFiles: false, downloading: false, requestStatuses: [] })).toBe('none')
  })
})

describe('playing a download while it runs', () => {
  const download = { userId: 'owner' }

  it('is for its owner, an administrator, or the member whose request it fulfils [spec: availability/play-requested-download]', () => {
    expect(mayOpenDownload({ userId: 'owner', isAdmin: false }, download, [])).toBe(true)
    expect(mayOpenDownload({ userId: 'admin', isAdmin: true }, download, [])).toBe(true)
    expect(mayOpenDownload({ userId: 'member', isAdmin: false }, download, ['member'])).toBe(true)
    expect(mayOpenDownload({ userId: 'member', isAdmin: false }, download, ['someone-else'])).toBe(false)
    expect(mayOpenDownload({ userId: 'member', isAdmin: false }, download, [])).toBe(false)
  })

  it('needs a running torrent download', () => {
    expect(isStreamableNow({ status: 'running', sourceType: 'magnet' })).toBe(true)
    expect(isStreamableNow({ status: 'submitted', sourceType: 'torrent' })).toBe(true)
    expect(isStreamableNow({ status: 'running', sourceType: 'http' })).toBe(false)
    expect(isStreamableNow({ status: 'queued', sourceType: 'magnet' })).toBe(false)
    expect(isStreamableNow({ status: 'paused', sourceType: 'magnet' })).toBe(false)
  })

  it('reports progress once the size is known', () => {
    expect(downloadProgress(50, 200)).toBe(0.25)
    expect(downloadProgress(300, 200)).toBe(1)
    expect(downloadProgress(10, null)).toBeNull()
    expect(downloadProgress(10, 0)).toBeNull()
  })
})

describe('seasons and episodes of a download', () => {
  it('holds a season its request or its release title names', () => {
    expect(downloadHoldsSeason({ releaseTitle: 'Show S02 1080p', requestSeasons: [] }, 2)).toBe(true)
    expect(downloadHoldsSeason({ releaseTitle: 'Show S01-S03', requestSeasons: [] }, 2)).toBe(true)
    expect(downloadHoldsSeason({ releaseTitle: 'Show S01', requestSeasons: [] }, 2)).toBe(false)
    expect(downloadHoldsSeason({ releaseTitle: 'Show Complete', requestSeasons: [2] }, 2)).toBe(true)
    expect(downloadHoldsSeason({ releaseTitle: null, requestSeasons: [null] }, 2)).toBe(false)
  })

  it("places episodes from the torrent's files, largest video per episode [spec: availability/season-episodes]", () => {
    const files = [
      { fileIdx: 0, path: 'Show/Show.S01E01.mkv', length: 100 },
      { fileIdx: 1, path: 'Show/Show.S01E01.sample.mkv', length: 5 },
      { fileIdx: 2, path: 'Show/Show.S01E02.mkv', length: 90 },
      { fileIdx: 3, path: 'Show/Show.S01E02.720p.mkv', length: 120 },
      { fileIdx: 4, path: 'Show/Show.S02E01.mkv', length: 100 },
      { fileIdx: 5, path: 'Show/Show.S01E03.nfo', length: 1 },
    ]
    expect(downloadEpisodes('Show S01-S02', files, 1)).toEqual({
      wholeSeason: false,
      episodes: new Map([
        [1, 0],
        [2, 3],
      ]),
    })
  })

  it('places a single-episode release by its title until its files are known', () => {
    expect(downloadEpisodes('Show S01E05 1080p', null, 1)).toEqual({
      wholeSeason: false,
      episodes: new Map([[5, null]]),
    })
    expect(downloadEpisodes('Show S01E05 1080p', [{ fileIdx: 2, path: 'episode.mkv', length: 9 }], 1)).toEqual({
      wholeSeason: false,
      episodes: new Map([[5, 2]]),
    })
  })

  it('takes a season pack with no known files as the whole season', () => {
    expect(downloadEpisodes('Show S01 1080p', null, 1)).toEqual({ wholeSeason: true })
    expect(downloadEpisodes('Show S01 1080p', [{ fileIdx: 0, path: 'a.mkv', length: 9 }], 1)).toEqual({
      wholeSeason: true,
    })
  })
})

describe('file order', () => {
  it('puts higher resolutions first, then larger files', () => {
    const file = (resolution: string, sizeBytes: number) => ({ quality: { resolution, source: 'webdl' }, sizeBytes })
    const files = [file('720p', 5), file('other', 50), file('2160p', 1), file('1080p', 2), file('1080p', 9)]
    expect(files.sort(compareFileQuality)).toEqual([
      file('2160p', 1),
      file('1080p', 9),
      file('1080p', 2),
      file('720p', 5),
      file('other', 50),
    ])
  })
})
