import type { MetadataRead, MetadataReadResult } from '@server/usecases/ports'
import { describe, expect, it } from 'vitest'
import { createDeezerArtwork } from './deezer-artwork'

const ok = (body: unknown): MetadataReadResult => ({ status: 200, body })

function cloudWith(answer: (read: MetadataRead) => MetadataReadResult) {
  const batches: MetadataRead[][] = []
  return {
    batches,
    cloud: {
      async batch(reads: MetadataRead[]) {
        batches.push(reads)
        return reads.map(answer)
      },
    },
  }
}

const query = (read: MetadataRead) => new URLSearchParams(read.path.split('?')[1]).get('q')

const OK_COMPUTER = {
  title: 'OK Computer',
  artist: { name: 'Radiohead' },
  cover_big: 'https://cdn/ok-500.jpg',
  cover_xl: 'https://cdn/ok-1000.jpg',
}

describe('Deezer artwork', () => {
  it('takes the cover of the album with the same title by the same artist, edition and case aside', async () => {
    const { cloud, batches } = cloudWith(() =>
      ok({
        data: [
          { ...OK_COMPUTER, title: 'OK Computer OKNOTOK 1997 2017', cover_xl: 'https://cdn/oknotok.jpg' },
          { ...OK_COMPUTER, title: 'OK Computer (Remastered)' },
        ],
      }),
    )
    const covers = await createDeezerArtwork(cloud).albumCovers([
      { key: 'a', title: 'ok computer', artist: 'Radiohead' },
    ])
    expect(covers).toEqual([{ imageUrl: 'https://cdn/ok-1000.jpg', thumbnailUrl: 'https://cdn/ok-500.jpg' }])
    expect(batches).toHaveLength(1)
    expect(query(batches[0]?.[0] as MetadataRead)).toBe('artist:"Radiohead" album:"ok computer"')
  })

  it('reads a linked Deezer album directly in one request', async () => {
    const { cloud, batches } = cloudWith(({ path }) => (path === 'album/123' ? ok(OK_COMPUTER) : ok({ data: [] })))
    await expect(
      createDeezerArtwork(cloud).albumCovers([
        { key: 'a', title: 'Different catalogue title', artist: null, deezerAlbumId: '123' },
      ]),
    ).resolves.toEqual([{ imageUrl: OK_COMPUTER.cover_xl, thumbnailUrl: OK_COMPUTER.cover_big }])
    expect(batches).toEqual([[{ provider: 'deezer', path: 'album/123' }]])
  })

  it('searches plainly when the advanced search misses, and gives up on another artist or a placeholder', async () => {
    const { cloud, batches } = cloudWith((read) => {
      const q = query(read) ?? ''
      if (q.startsWith('artist:')) return ok({ data: [] })
      if (q.includes('OK Computer')) return ok({ data: [OK_COMPUTER] })
      if (q.includes('Kid A')) {
        return ok({ data: [{ title: 'Kid A', artist: { name: 'Kid A Tribute' }, cover_xl: 'https://cdn/x.jpg' }] })
      }
      return ok({
        data: [{ title: 'Amnesiac', artist: { name: 'Radiohead' }, cover_xl: 'https://x/images/cover//1.jpg' }],
      })
    })
    const covers = await createDeezerArtwork(cloud).albumCovers([
      { key: 'a', title: 'OK Computer', artist: 'Radiohead' },
      { key: 'b', title: 'Kid A', artist: 'Radiohead' },
      { key: 'c', title: 'Amnesiac', artist: 'Radiohead' },
      { key: 'd', title: 'Untitled', artist: null },
    ])
    expect(covers).toEqual([
      { imageUrl: 'https://cdn/ok-1000.jpg', thumbnailUrl: 'https://cdn/ok-500.jpg' },
      null,
      null,
      null,
    ])
    expect(batches.map((batch) => batch.length)).toEqual([3, 3])
    expect(query(batches[1]?.[0] as MetadataRead)).toBe('Radiohead OK Computer')
  })

  it('leaves an album unknown when Deezer answers with an error', async () => {
    const { cloud } = cloudWith(() => ok({ error: { type: 'Exception', message: 'Quota limit exceeded' } }))
    await expect(
      createDeezerArtwork(cloud).albumCovers([{ key: 'a', title: 'OK Computer', artist: 'Radiohead' }]),
    ).resolves.toEqual([undefined])
  })

  it("reads the linked Deezer artists and keeps the best known one's photo, or searches by exact name", async () => {
    const { cloud, batches } = cloudWith((read) => {
      if (read.path === 'artist/399') {
        return ok({
          name: 'Radiohead',
          nb_fan: 3e6,
          picture_big: 'https://cdn/rh-500.jpg',
          picture_xl: 'https://cdn/rh.jpg',
        })
      }
      if (read.path === 'artist/323887691')
        return ok({ name: 'Radiohead', nb_fan: 12, picture_xl: 'https://cdn/other.jpg' })
      return ok({
        data: [
          { name: 'Björk Tribute', nb_fan: 9e6, picture_xl: 'https://cdn/tribute.jpg' },
          { name: 'björk', nb_fan: 10, picture_xl: 'https://cdn/bjork.jpg' },
        ],
      })
    })
    const photos = await createDeezerArtwork(cloud).artistPhotos([
      { key: 'rh', name: 'Radiohead', deezerIds: ['323887691', '399'] },
      { key: 'bj', name: 'Björk' },
    ])
    expect(photos).toEqual([
      { imageUrl: 'https://cdn/rh.jpg', thumbnailUrl: 'https://cdn/rh-500.jpg' },
      { imageUrl: 'https://cdn/bjork.jpg', thumbnailUrl: 'https://cdn/bjork.jpg' },
    ])
    expect(batches[0]?.map((read) => read.path)).toEqual([
      'artist/323887691',
      'artist/399',
      'search/artist?q=Bj%C3%B6rk&limit=5',
    ])
  })
})
