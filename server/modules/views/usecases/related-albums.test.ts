import { MetadataBusyError } from '@server/kernel/errors'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { readRelatedMusicAlbums } from './related-albums'

const id = 'a74b1b7f-71a5-4011-9441-d0b5e4122711'

describe('the related shelf of an album page', () => {
  it('uses one composed discography for the related shelf, its studio albums and EPs, and keeps optional failures separate', async () => {
    const deps = {} as Deps
    const source = { artists: [{ id }], releaseGroupMbid: id } as never
    const studio = { primaryType: 'Album', secondaryTypes: [], appearance: false }
    const other = { ...studio, releaseGroupMbid: 'another' }
    const read = vi.fn(async () => ({
      albums: [
        { ...studio, releaseGroupMbid: id },
        other,
        { ...studio, releaseGroupMbid: 'single', primaryType: 'Single' },
        { ...studio, releaseGroupMbid: 'live', secondaryTypes: ['Live'] },
        { ...studio, releaseGroupMbid: 'guest', appearance: true },
      ],
    }))
    Object.assign(deps, { artistAlbums: { read } })
    await expect(readRelatedMusicAlbums(deps, source)).resolves.toEqual([other])
    expect(read).toHaveBeenCalledExactlyOnceWith(id)
    read.mockRejectedValueOnce(new Error('offline'))
    await expect(readRelatedMusicAlbums(deps, source)).resolves.toEqual([])
    read.mockRejectedValueOnce(new MetadataBusyError(30))
    await expect(readRelatedMusicAlbums(deps, source)).rejects.toBeInstanceOf(MetadataBusyError)
    await expect(readRelatedMusicAlbums(deps, { artists: [] } as never)).resolves.toEqual([])
  })
})
