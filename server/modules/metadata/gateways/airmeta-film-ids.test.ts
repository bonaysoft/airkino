import { MetadataBusyError } from '@server/kernel/errors'
import { describe, expect, it, vi } from 'vitest'
import type { MetadataRead, MetadataReadResult } from '../ports'
import { createAirMetaFilmIds } from './airmeta-film-ids'

describe('createAirMetaFilmIds', () => {
  it('reads Douban and Letterboxd films through one batch, telling a miss from a film still being matched', async () => {
    const batch = vi.fn(
      async (reads: MetadataRead[]): Promise<MetadataReadResult[]> =>
        reads.map((read) =>
          read.path === 'douban/film/1292052'
            ? { status: 200, body: { tmdb: { kind: 'movie', id: 278 } } }
            : read.path === 'letterboxd/film/no-such-film'
              ? { status: 200, body: { tmdb: null } }
              : { status: 503, body: null, retryAfterSeconds: 30 },
        ),
    )
    const answers = await createAirMetaFilmIds({ batch }).match([
      { source: 'douban', id: '1292052' },
      { source: 'letterboxd', id: 'no-such-film' },
      { source: 'letterboxd', id: 'parasite-2019' },
    ])

    expect(batch).toHaveBeenCalledTimes(1)
    expect(batch.mock.calls[0]?.[0]).toEqual([
      { provider: 'ids', path: 'douban/film/1292052' },
      { provider: 'ids', path: 'letterboxd/film/no-such-film' },
      { provider: 'ids', path: 'letterboxd/film/parasite-2019' },
    ])
    expect(answers).toEqual([{ kind: 'movie', tmdbId: 278 }, null, undefined])
  })

  it('stops as busy when AirMeta has spent its budget', async () => {
    const batch = vi.fn(
      async (reads: MetadataRead[]): Promise<MetadataReadResult[]> =>
        reads.map((_, index) =>
          index === 0 ? { status: 200, body: { tmdb: null } } : { status: 429, body: null, retryAfterSeconds: 45 },
        ),
    )
    await expect(
      createAirMetaFilmIds({ batch }).match([
        { source: 'douban', id: '1' },
        { source: 'douban', id: '2' },
      ]),
    ).rejects.toEqual(new MetadataBusyError(45))
  })

  it('reads nothing for no films', async () => {
    const batch = vi.fn()
    expect(await createAirMetaFilmIds({ batch }).match([])).toEqual([])
    expect(batch).not.toHaveBeenCalled()
  })
})
