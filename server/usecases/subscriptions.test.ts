import { ResourceNotFoundError } from '@server/kernel/errors'
import { memorySubscriptions } from '@server/test-support/memory-subscriptions'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import {
  airedSeasons,
  changeSubscription,
  followSubject,
  SubscriptionInvalidError,
  subscriptionSubject,
  unfollowSubject,
} from './subscriptions'

vi.mock('@server/modules/metadata', async (original) => ({
  ...(await original<typeof import('@server/modules/metadata')>()),
  resolveSourceTarget: vi.fn(async () => ({ provider: 'tmdb' })),
}))
vi.mock('./item-cards', () => ({
  titleCard: vi.fn(async () => ({ title: 'Severance', posterUrl: 'https://img.test/severance.jpg' })),
}))
vi.mock('./item-refresh', () => ({
  followedSeriesItem: vi.fn(async () => 'series-item'),
  refreshTitleSoon: vi.fn(),
}))
vi.mock('./music-artist', () => ({
  getMusicArtistPage: vi.fn(async () => ({ name: 'Radiohead', photoUrl: 'https://img.test/radiohead.jpg' })),
}))
vi.mock('./book-authors', () => ({
  getBookAuthor: vi.fn(async () => ({ name: 'Ursula K. Le Guin', photoUrl: null })),
}))

const NOW = Date.parse('2026-06-01T08:00:00.000Z')
const ARTIST = 'musicbrainz:artist:a74b1b7f-71a5-4011-9441-d0b5e4122711'
const AUTHOR = 'openlibrary:author:OL31353A'
const SERIES = 'tmdb:tv:95396'

function setup() {
  const store = memorySubscriptions()
  const withdrawForSubscription = vi.fn(async () => ['pending-request'])
  const seasons = vi.fn(async () => [
    { seasonNumber: 0, airDate: '2021-01-01' },
    { seasonNumber: 1, airDate: '2022-02-18' },
    { seasonNumber: 2, airDate: '2025-01-17' },
    { seasonNumber: 3, airDate: '2027-01-01' },
  ])
  const deps = {
    subscriptionsRepo: store.repo,
    requestsRepo: { withdrawForSubscription },
    mediaProvider: { seasons },
  } as unknown as Deps
  return { deps, ...store, withdrawForSubscription }
}

describe('following', () => {
  it('tells what can be followed', () => {
    expect(subscriptionSubject(ARTIST)).toBe('artist')
    expect(subscriptionSubject(AUTHOR)).toBe('author')
    expect(subscriptionSubject('doubanbook:author:4561353')).toBe('author')
    expect(subscriptionSubject(SERIES)).toBe('series')
    expect(subscriptionSubject('qidian:novel:1')).toBeNull()
    expect(subscriptionSubject('tmdb:movie:1')).toBeNull()
  })

  it('follows to be told by default, and takes a scope and formats only where they apply', async () => {
    const { deps, follows } = setup()
    await expect(followSubject(deps, 'alice', ARTIST, {}, 'en', NOW)).resolves.toMatchObject({
      subject: 'artist',
      mode: 'notify',
      scope: null,
      bookFormats: null,
      title: 'Radiohead',
      imageUrl: 'https://img.test/radiohead.jpg',
    })
    expect(follows[0]).toMatchObject({ known: null, nextCheckAt: NOW })
    await expect(
      followSubject(deps, 'alice', AUTHOR, { mode: 'auto', bookFormats: 'both' }, 'en', NOW),
    ).resolves.toMatchObject({ mode: 'auto', scope: 'new', bookFormats: 'both', title: 'Ursula K. Le Guin' })
    await expect(followSubject(deps, 'alice', SERIES, { scope: 'all' })).rejects.toBeInstanceOf(
      SubscriptionInvalidError,
    )
    await expect(followSubject(deps, 'alice', ARTIST, { bookFormats: 'ebook' })).rejects.toBeInstanceOf(
      SubscriptionInvalidError,
    )
  })

  it('knows the seasons a series has aired when it is followed [spec: series/follow-new-seasons]', async () => {
    const { deps, follows } = setup()
    await expect(followSubject(deps, 'alice', SERIES, { mode: 'auto' }, 'en', NOW)).resolves.toMatchObject({
      subject: 'series',
      mode: 'auto',
      title: 'Severance',
    })
    expect(follows[0]?.known).toEqual(['1', '2'])
    expect(airedSeasons([], NOW)).toEqual([])
  })

  it('changes how a follow is followed, and reads it at the next run when it starts requesting', async () => {
    const { deps, follows } = setup()
    await followSubject(deps, 'alice', ARTIST, {}, 'en', NOW)
    follows[0] = { ...(follows[0] as (typeof follows)[number]), nextCheckAt: NOW + 1000 }
    await expect(
      changeSubscription(deps, 'alice', ARTIST, { mode: 'auto', scope: 'all' }, NOW + 5),
    ).resolves.toMatchObject({
      mode: 'auto',
      scope: 'all',
    })
    expect(follows[0]?.nextCheckAt).toBe(NOW + 5)
    // Back to telling: the scope goes with the requests.
    await expect(changeSubscription(deps, 'alice', ARTIST, { mode: 'notify' })).resolves.toMatchObject({
      mode: 'notify',
      scope: null,
    })
    await expect(changeSubscription(deps, 'bob', ARTIST, {})).rejects.toBeInstanceOf(ResourceNotFoundError)
  })

  it('withdraws the requests a follow made that are not downloading when it ends [spec: music/artist-unfollow]', async () => {
    const { deps, follows, withdrawForSubscription } = setup()
    const follow = await followSubject(deps, 'alice', ARTIST, { mode: 'auto' }, 'en', NOW)
    await expect(unfollowSubject(deps, 'alice', ARTIST, NOW + 1)).resolves.toEqual(['pending-request'])
    expect(withdrawForSubscription).toHaveBeenCalledWith(follow.id, NOW + 1)
    expect(follows).toEqual([])
    await expect(unfollowSubject(deps, 'alice', ARTIST)).rejects.toBeInstanceOf(ResourceNotFoundError)
  })
})
