// Virtual works nothing in the instance needs are swept (ADR 0024): no member marks or lists them,
// the library holds none of them, and no request names them or any part of them.
import { env } from 'cloudflare:test'
import { createDeps } from '@server/composition'
import { movieKey, seriesKey } from '@server/modules/library'
import { describe, expect, it } from 'vitest'
import { markTitle, testLibrary } from './library-fixtures'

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
    await request(userId, await virtualFilm(7002))
    await markTitle({ userId, mediaType: 'movie', tmdbId: 7003 })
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

    const { itemCards } = createDeps(env)
    // A work younger than the cutoff is kept.
    expect(await itemCards.listUnreferenced(now - 60_000, 50)).toEqual([])
    const found = await itemCards.listUnreferenced(Date.now() + 1_000, 50)
    expect(found).toEqual([
      { itemId: unneeded, mediaKey: 'tmdb:movie:7001' },
      { itemId: unsaved, mediaKey: 'tmdb:movie:7005' },
    ])
    expect(found.map(({ itemId }) => itemId)).not.toContain(series)

    await itemCards.remove([unneeded, unsaved])
    expect(await itemCards.listUnreferenced(Date.now() + 1_000, 50)).toEqual([])
    expect(await testLibrary().libraryCatalog.find(movieKey(7001))).toBeNull()
  })
})
