// Virtual works nothing in the instance needs are swept (ADR 0025): the library holds none of them,
// and no member marks or lists them, no request names them or any part of them, and no live
// subscription follows or handled them. The sweep runs in views over each module's answer.
import { env } from 'cloudflare:test'
import { createDeps } from '@server/composition'
import { listUnneededWorks, movieKey, seriesKey } from '@server/modules/library'
import { subscriptionRecord } from '@server/modules/subscriptions/testing'
import { sweepUnneededWorks } from '@server/modules/views'
import { describe, expect, it } from 'vitest'
import { fileVideo, markTitle, testLibrary } from './library-fixtures'

async function virtualFilm(tmdbId: number): Promise<string> {
  const [itemId] = await testLibrary().libraryCatalog.describe({
    collection: 'movies',
    items: [{ key: movieKey(tmdbId), card: { title: `Film ${tmdbId}` } }],
  })
  return itemId as string
}

async function request(userId: string, itemId: string, status = 'completed') {
  const now = Date.now()
  await env.DB.prepare(
    `INSERT INTO requests (id, requested_by_user_id, item_id, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(crypto.randomUUID(), userId, itemId, status, now, now)
    .run()
}

describe('virtual works nothing needs', () => {
  it('lists only works no mark, list, held part or request keeps, and removes them', async () => {
    const userId = 'sweep-member'
    const now = Date.now()
    await env.DB.prepare(
      `INSERT INTO users (id, name, email, role, disabled, created_at, updated_at)
       VALUES (?, ?, ?, 'user', 0, ?, ?)`,
    )
      .bind(userId, userId, `${userId}@airkino.test`, now, now)
      .run()
    const unneeded = await virtualFilm(7001)
    const requested = await virtualFilm(7002)
    await request(userId, requested)
    await markTitle({ userId, mediaType: 'movie', tmdbId: 7003 })
    const marked = (await testLibrary().libraryCatalog.find(movieKey(7003))) as string
    // A film a member saved and then removed: its row stays, saying nothing, and keeps nothing.
    await markTitle({ userId, mediaType: 'movie', tmdbId: 7005 })
    const unsaved = (await testLibrary().libraryCatalog.find(movieKey(7005))) as string
    await env.DB.prepare(
      `UPDATE jf_user_playback SET favorited_at = NULL, is_played = 0, position_ticks = 0, text_position = NULL
       WHERE user_id = ? AND item_id = ?`,
    )
      .bind(userId, unsaved)
      .run()
    // A request for a season keeps its series.
    const [series, season] = await testLibrary().libraryCatalog.describe({
      collection: 'tvshows',
      items: [
        { key: seriesKey(7004), card: { title: 'Series 7004' } },
        {
          key: { type: 'Season', series: { provider: 'tmdb-tv', externalId: '7004' }, seasonNumber: 1 },
          indexNumber: 1,
          card: { title: 'Season 1' },
        },
      ],
    })
    await request(userId, season as string, 'pending')
    // A film only a member's list has.
    const listed = await virtualFilm(7006)
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO jf_custom_lists (id, kind, owner_user_id, name, source, details, created_at, updated_at)
         VALUES ('sweep-list', 'Playlist', ?, 'Watch later', 'manual', '{}', ?, ?)`,
      ).bind(userId, now, now),
      env.DB.prepare(
        `INSERT INTO jf_custom_list_items (id, list_id, item_id, position, created_at, updated_at)
         VALUES ('sweep-list-entry', 'sweep-list', ?, 0, ?, ?)`,
      ).bind(listed, now, now),
    ])
    // A series the library holds one episode of: the held part keeps it.
    await env.DB.prepare(
      `INSERT INTO storages (id, name, kind, endpoint, bucket, credentials_encrypted, created_at, updated_at)
       VALUES ('sweep-storage', 'Sweep', 's3', 'https://s3.test', 'media', 'encrypted', ?, ?)`,
    )
      .bind(now, now)
      .run()
    await fileVideo({
      storageId: 'sweep-storage',
      tmdbId: 7007,
      mediaType: 'series',
      season: 1,
      episode: 1,
      fileName: 'S01E01.mkv',
    })
    const held = (await testLibrary().libraryCatalog.find(seriesKey(7007))) as string

    const deps = createDeps(env)
    const later = Date.now() + 2 * 86_400_000
    // A work younger than the cutoff is kept.
    expect(await deps.itemCards.listUnreferenced(now - 60_000, 50)).toEqual([])
    // The library lists the works it holds no part of; the requests and the shelf say which they keep.
    const candidates = (await listUnneededWorks(deps, later, 50, null)).map(({ itemId }) => itemId)
    expect(candidates).not.toContain(held)
    expect(await deps.requestsRepo.keptItems(candidates)).toEqual(new Set([requested, series]))
    expect(await deps.memberRowsRepo.keptItems(candidates)).toEqual(new Set([marked, listed]))

    expect(await sweepUnneededWorks(deps, later)).toBe(2)
    expect(await testLibrary().libraryCatalog.find(movieKey(7001))).toBeNull()
    expect(await testLibrary().libraryCatalog.find(movieKey(7005))).toBeNull()
    expect(await testLibrary().libraryCatalog.find(movieKey(7002))).toBe(requested)
    expect(await testLibrary().libraryCatalog.find(seriesKey(7004))).toBe(series)
    expect(await testLibrary().libraryCatalog.find(movieKey(7006))).toBe(listed)
    expect(unneeded).toBeTruthy()
  })

  it('keeps a work a live subscription follows or has handled, and not one a removed one did', async () => {
    const userId = 'sweep-subscriber'
    const now = Date.now()
    await env.DB.prepare(
      `INSERT INTO users (id, name, email, role, disabled, created_at, updated_at)
       VALUES (?, ?, ?, 'user', 0, ?, ?)`,
    )
      .bind(userId, userId, `${userId}@airkino.test`, now, now)
      .run()
    const deps = createDeps(env)
    const subscribe = (source: 'series' | 'list', sourceKey: string, itemId: string | null = null) =>
      deps.subscriptionsRepo.subscribe(
        subscriptionRecord({ userId, source, sourceKey, itemId, action: 'notify', createdAt: now, updatedAt: now }),
      )
    // A followed series, only the subject of its subscription.
    const [followed] = await testLibrary().libraryCatalog.describe({
      collection: 'tvshows',
      items: [{ key: seriesKey(7101), card: { title: 'Followed' } }],
    })
    await subscribe('series', 'tmdb:tv:7101', followed as string)
    // A film only a list subscription has handled.
    const listed = await virtualFilm(7102)
    const list = await subscribe('list', 'tmdb:7102')
    // A series of which a subscription handled only a season.
    const [seasoned, season] = await testLibrary().libraryCatalog.describe({
      collection: 'tvshows',
      items: [
        { key: seriesKey(7103), card: { title: 'Seasoned' } },
        {
          key: { type: 'Season', series: { provider: 'tmdb-tv', externalId: '7103' }, seasonNumber: 1 },
          indexNumber: 1,
          card: { title: 'Season 1' },
        },
      ],
    })
    await deps.subscriptionsRepo.recordItems(
      list.id,
      [
        { itemId: listed, state: 'seen' },
        { itemId: season as string, state: 'seen' },
      ],
      now,
    )
    // A film a removed subscription handled keeps nothing.
    const dropped = await virtualFilm(7104)
    const removed = await subscribe('list', 'tmdb:7104')
    await deps.subscriptionsRepo.recordItems(removed.id, [{ itemId: dropped, state: 'seen' }], now)
    await deps.subscriptionsRepo.remove(removed.id)

    expect(await deps.subscriptionsRepo.keptItems([followed as string, listed, seasoned as string, dropped])).toEqual(
      new Set([followed, listed, seasoned]),
    )
    expect(await sweepUnneededWorks(deps, Date.now() + 2 * 86_400_000)).toBe(1)
    expect(await testLibrary().libraryCatalog.find(movieKey(7104))).toBeNull()
    expect(await testLibrary().libraryCatalog.find(movieKey(7102))).toBe(listed)
    expect(await testLibrary().libraryCatalog.find(seriesKey(7101))).toBe(followed)
    expect(await testLibrary().libraryCatalog.find(seriesKey(7103))).toBe(seasoned)
  })
})
