import { ResourceConflictError, ResourceNotFoundError } from '@server/kernel/errors'
import type { CatalogEntry } from '@server/modules/library'
import type { PlaylistTitle } from '@shared/types/shelf'
import { describe, expect, it, vi } from 'vitest'
import type { PlaylistEntryRecord, PlaylistRecord } from '../ports'
import type { ShelfDeps as Deps } from './deps'
import {
  addPlaylistTitles,
  createPlaylist,
  deletePlaylist,
  getPlaylist,
  getPlaylistEntry,
  listPlaylists,
  movePlaylistEntry,
  removePlaylistEntry,
} from './playlists'

const TICKS_PER_MINUTE = 60 * 10_000_000

function item(overrides: Partial<CatalogEntry> & Pick<CatalogEntry, 'itemId'>): CatalogEntry {
  return {
    type: 'Movie',
    tmdbId: 550,
    title: 'Fight Club',
    episodeTitle: null,
    seasonNumber: null,
    episodeNumber: null,
    year: 1999,
    overview: 'An insomniac…',
    rating: 8.44,
    posterPath: '/fc.jpg',
    backdropPath: '/fc-bd.jpg',
    runtimeTicks: 139 * TICKS_PER_MINUTE,
    ...overrides,
  }
}

const OWN: PlaylistRecord = {
  id: 'pl-1',
  name: '周末电影夜',
  ownerUserId: 'user-1',
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-02T10:00:00.000Z',
}

const ENTRIES: PlaylistEntryRecord[] = [
  { entryId: 'e1', item: item({ itemId: 'm1' }) },
  {
    entryId: 'e2',
    item: item({
      itemId: 'ep1',
      type: 'Episode',
      tmdbId: 95396,
      title: 'Severance',
      episodeTitle: 'Good News About Hell',
      seasonNumber: 1,
      episodeNumber: 1,
      year: null,
      rating: null,
      posterPath: null,
      backdropPath: null,
      runtimeTicks: 57 * TICKS_PER_MINUTE,
    }),
  },
  { entryId: 'e3', item: item({ itemId: 'a1', type: 'Audio', tmdbId: null, runtimeTicks: null }) },
]

function depsWith(
  stored: Array<PlaylistRecord & { entries: PlaylistEntryRecord[] }>,
  titles: Record<string, string[]> = {},
) {
  const repo = {
    listVisible: vi.fn(async () => ({ items: stored, total: stored.length })),
    get: vi.fn(async (id: string) => stored.find((playlist) => playlist.id === id) ?? null),
    create: vi.fn(async (input: { ownerUserId: string; name: string; itemIds: string[] }) => {
      const created = { ...OWN, id: 'pl-new', name: input.name, ownerUserId: input.ownerUserId, entries: [] }
      stored.push(created)
      return created
    }),
    delete: vi.fn(async () => undefined),
    append: vi.fn(async () => undefined),
    removeEntry: vi.fn(async (_id: string, entryId: string) => entryId !== 'missing'),
    reorder: vi.fn(async () => undefined),
    findTitleItems: vi.fn(async (title: PlaylistTitle) => titles[`${title.kind}:${title.tmdbId}`] ?? []),
  }
  return { deps: { playlistsRepo: repo } as never as Deps, repo }
}

describe('playlists', () => {
  it('lists playlists with their video and music counts and the first four covers', async () => {
    const { deps, repo } = depsWith([{ ...OWN, entries: ENTRIES }])

    const { items, total } = await listPlaylists(
      deps,
      'user-1',
      { kind: 'all', orderBy: 'updatedAt desc' },
      { limit: 20, offset: 0 },
    )

    expect(repo.listVisible).toHaveBeenCalledWith(
      'user-1',
      { kind: 'all', orderBy: 'updatedAt desc' },
      { limit: 20, offset: 0 },
    )
    expect(total).toBe(1)
    expect(items).toEqual([
      {
        id: 'pl-1',
        name: '周末电影夜',
        videoCount: 2,
        audioCount: 1,
        covers: ['https://image.tmdb.org/t/p/w780/fc-bd.jpg', 'https://image.tmdb.org/t/p/w780/fc-bd.jpg'],
        createdAt: '2026-12-01T10:00:00.000Z',
        updatedAt: '2026-12-02T10:00:00.000Z',
      },
    ])
  })

  it('reads a playlist with its entries in order and its running time', async () => {
    const playlist = await getPlaylist(depsWith([{ ...OWN, entries: ENTRIES }]).deps, 'user-1', 'pl-1')

    expect(playlist.runtimeSeconds).toBe((139 + 57) * 60)
    expect(playlist.entries).toEqual([
      expect.objectContaining({ entryId: 'e1', kind: 'movie', tmdbId: 550, releaseYear: '1999', rating: 8.4 }),
      expect.objectContaining({
        entryId: 'e2',
        kind: 'episode',
        tmdbId: 95396,
        seasonNumber: 1,
        episodeNumber: 1,
        episodeTitle: 'Good News About Hell',
        releaseYear: null,
        rating: null,
        posterUrl: null,
        runtimeSeconds: 57 * 60,
      }),
      expect.objectContaining({ entryId: 'e3', kind: 'other', seasonNumber: null, runtimeSeconds: null }),
    ])
    const empty = await getPlaylist(depsWith([{ ...OWN, entries: [] }]).deps, 'user-1', 'pl-1')
    expect(empty.runtimeSeconds).toBeNull()
  })

  it("keeps someone else's playlist out of reach, and one without an owner shared [spec: playlists/private]", async () => {
    const others = { ...OWN, id: 'pl-2', ownerUserId: 'user-2', entries: [] }
    const shared = { ...OWN, id: 'pl-3', ownerUserId: null, entries: [] }
    const { deps, repo } = depsWith([others, shared])

    await expect(getPlaylist(deps, 'user-1', 'pl-2')).rejects.toBeInstanceOf(ResourceNotFoundError)
    await expect(deletePlaylist(deps, 'user-1', 'pl-2')).rejects.toBeInstanceOf(ResourceNotFoundError)
    await expect(getPlaylist(deps, 'user-1', 'gone')).rejects.toBeInstanceOf(ResourceNotFoundError)
    expect(repo.delete).not.toHaveBeenCalled()

    await deletePlaylist(deps, 'user-1', 'pl-3')
    expect(repo.delete).toHaveBeenCalledWith('pl-3')
  })

  it('creates a playlist from films and series the library holds [spec: playlists/jellyfin-shared]', async () => {
    const { deps, repo } = depsWith([], { 'movie:550': ['m1'], 'tv:95396': ['ep1', 'ep2'] })

    const created = await createPlaylist(deps, 'user-1', {
      name: '周末电影夜',
      titles: [
        { kind: 'movie', tmdbId: 550 },
        { kind: 'tv', tmdbId: 95396 },
      ],
    })

    expect(repo.create).toHaveBeenCalledWith({
      ownerUserId: 'user-1',
      name: '周末电影夜',
      itemIds: ['m1', 'ep1', 'ep2'],
    })
    expect(created).toMatchObject({ id: 'pl-new', name: '周末电影夜' })
    await expect(
      createPlaylist(deps, 'user-1', { name: 'x', titles: [{ kind: 'movie', tmdbId: 13 }] }),
    ).rejects.toBeInstanceOf(ResourceConflictError)
  })

  it('adds titles at the end, removes an entry and moves one', async () => {
    const { deps, repo } = depsWith([{ ...OWN, entries: ENTRIES }], { 'episode:95396': ['ep2'] })

    await addPlaylistTitles(deps, 'user-1', 'pl-1', [
      { kind: 'episode', tmdbId: 95396, seasonNumber: 1, episodeNumber: 2 },
    ])
    expect(repo.append).toHaveBeenCalledWith('pl-1', ['ep2'])
    await expect(getPlaylistEntry(deps, 'user-1', 'pl-1', 'e2')).resolves.toMatchObject({ entryId: 'e2' })
    await expect(getPlaylistEntry(deps, 'user-1', 'pl-1', 'missing')).rejects.toBeInstanceOf(ResourceNotFoundError)

    await removePlaylistEntry(deps, 'user-1', 'pl-1', 'e2')
    expect(repo.removeEntry).toHaveBeenCalledWith('pl-1', 'e2')
    await expect(removePlaylistEntry(deps, 'user-1', 'pl-1', 'missing')).rejects.toBeInstanceOf(ResourceNotFoundError)

    await movePlaylistEntry(deps, 'user-1', 'pl-1', 'e3', 0)
    expect(repo.reorder).toHaveBeenCalledWith('pl-1', ['e3', 'e1', 'e2'])
    await expect(movePlaylistEntry(deps, 'user-1', 'pl-1', 'nope', 0)).rejects.toBeInstanceOf(ResourceNotFoundError)
  })
})
