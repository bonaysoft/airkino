import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { readMusicAlbum, readMusicRecording } from './music-detail'

const id = 'a74b1b7f-71a5-4011-9441-d0b5e4122711'

function fixture(mode: 'custom' | 'managed') {
  const album = vi.fn(async () => ({ title: 'Composed album' }))
  const recording = vi.fn(async () => ({ title: 'Composed song' }))
  const legacyAlbum = vi.fn(async () => ({ title: 'Custom album' }))
  const legacyRecording = vi.fn(async () => ({ title: 'Custom song' }))
  const deps = {
    mediaSourcesRepo: { findEnabled: async () => ({ options: { mode }, credentials: {} }) },
    metadataCloud: {
      baseUrl: (id: string) => `https://airmeta.test/v1/${id}`,
      providers: async () => ['musicbrainz', 'coverartarchive'],
    },
    musicDetail: { album, recording },
    musicProvider: { details: legacyAlbum, recording: legacyRecording },
  } as unknown as Deps
  return { deps, album, recording, legacyAlbum, legacyRecording }
}

describe('music detail source selection', () => {
  it('uses one composed read for a managed album or recording', async () => {
    const { deps, album, recording, legacyAlbum, legacyRecording } = fixture('managed')
    await expect(readMusicAlbum(deps, `musicbrainz:release-group:${id}`)).resolves.toMatchObject({
      title: 'Composed album',
    })
    await expect(readMusicRecording(deps, `musicbrainz:recording:${id}`)).resolves.toMatchObject({
      title: 'Composed song',
    })
    expect(album).toHaveBeenCalledExactlyOnceWith(id)
    expect(recording).toHaveBeenCalledExactlyOnceWith(id)
    expect(legacyAlbum).not.toHaveBeenCalled()
    expect(legacyRecording).not.toHaveBeenCalled()
  })

  it('keeps custom sources and edition keys usable', async () => {
    const { deps, album, recording } = fixture('custom')
    await expect(readMusicAlbum(deps, `musicbrainz:release-group:${id}`)).resolves.toMatchObject({
      title: 'Custom album',
    })
    await expect(readMusicRecording(deps, `musicbrainz:recording:${id}`)).resolves.toMatchObject({
      title: 'Custom song',
    })
    await expect(readMusicAlbum(fixture('managed').deps, `musicbrainz:release:${id}`)).resolves.toMatchObject({
      title: 'Custom album',
    })
    expect(album).not.toHaveBeenCalled()
    expect(recording).not.toHaveBeenCalled()
  })
})
