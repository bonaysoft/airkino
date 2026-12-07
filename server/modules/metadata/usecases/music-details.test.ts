import { createMemoryUserSettings } from '@server/modules/identity/testing'
import { createMemorySiteSettings } from '@server/modules/platform'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { readMusicAlbum, readMusicRecording } from './music-details'

const id = 'a74b1b7f-71a5-4011-9441-d0b5e4122711'

function fixture(connection: 'direct' | 'proxy') {
  const album = vi.fn(async () => ({ title: 'Composed album' }))
  const recording = vi.fn(async () => ({ title: 'Composed song' }))
  const legacyAlbum = vi.fn(async () => ({ title: 'Direct album' }))
  const legacyRecording = vi.fn(async () => ({ title: 'Direct song' }))
  const deps = {
    siteSettings: createMemorySiteSettings(),
    userSettings: createMemoryUserSettings(),
    mediaSourcesRepo: { findEnabled: async () => ({ options: { connection }, credentials: {} }) },
    metadataCloud: {
      baseUrl: (id: string) => `https://airmeta.test/api/mirrors/${id}`,
      providers: async () => ['musicbrainz'],
    },
    musicDetail: { album, recording },
    musicProvider: { details: legacyAlbum, recording: legacyRecording },
  } as unknown as Deps
  return { deps, album, recording, legacyAlbum, legacyRecording }
}

describe('music detail source selection', () => {
  it.each(['proxy', 'direct'] as const)('composes albums and recordings with a %s connection', async (connection) => {
    const { deps, album, recording, legacyAlbum, legacyRecording } = fixture(connection)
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

  it('reads release editions from the provider', async () => {
    const { deps, album } = fixture('direct')
    await expect(readMusicAlbum(deps, `musicbrainz:release:${id}`)).resolves.toMatchObject({ title: 'Direct album' })
    expect(album).not.toHaveBeenCalled()
  })
})
