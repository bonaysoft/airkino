import { env } from 'cloudflare:test'
import { app } from '@server/app'
import { afterEach, expect, it, vi } from 'vitest'
import { sessionCookie, sessionInsert } from './sessions'

const AIRMETA = 'https://music-charts.app.test'
const COVER = 'https://covers.app.test/radiohead.svg'

afterEach(() => vi.unstubAllGlobals())

async function signInMember(): Promise<string> {
  const token = crypto.randomUUID()
  const now = Date.now()
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO users (id, name, email, role, disabled, created_at, updated_at)
       VALUES ('charts-member', 'Member', 'charts-member@app.test', 'user', 0, ?, ?)`,
    ).bind(now, now),
    sessionInsert(env.DB, 'charts-member', token),
  ])
  return await sessionCookie(token)
}

function request(path: string, cookie: string) {
  return app.fetch(new Request(`https://app.test${path}`, { headers: { Cookie: cookie } }), {
    ...env,
    AIRMETA_ORIGIN: AIRMETA,
    AIRMETA_LISTING_CACHE: 'off',
  })
}

it('reads a chart page and its artwork from AirMeta in one request each time, keeping no copy', async () => {
  const cookie = await signInMember()
  const charts: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = new URL(input instanceof Request ? input.url : input.toString())
      expect(url.origin).toBe(AIRMETA)
      if (url.pathname === '/api/mirrors/providers') {
        return Response.json({
          items: [{ id: 'musicbrainz', name: 'MusicBrainz', basePath: '/api/mirrors/musicbrainz' }],
        })
      }
      expect(url.pathname).toBe('/api/music/charts/deezer-artists')
      charts.push(url.search)
      return Response.json({
        items: [
          {
            rank: 1,
            id: '399',
            title: null,
            artist: 'Radiohead',
            source: 'deezer',
            type: 'artist',
            imageUrl: COVER,
            musicbrainz: null,
          },
        ],
        pagination: { page: 1, pageSize: 50, total: 1, totalPages: 1 },
      })
    }),
  )
  const tables = await env.DB.prepare('SELECT COUNT(*) AS rows FROM jf_media_items').first<{ rows: number }>()

  for (const read of [1, 2]) {
    const response = await request('/api/charts/artists-top/entries?page=1&pageSize=50', cookie)
    expect(response.status, await response.clone().text()).toBe(200)
    const body = (await response.json()) as { items: Array<Record<string, unknown>> }
    expect(body.items).toHaveLength(1)
    expect(body.items[0]).toMatchObject({
      rank: 1,
      item: { title: 'Radiohead', mediaKey: 'deezer:artist:399', thumbnailUrl: COVER },
    })
    expect(charts).toHaveLength(read)
  }
  expect(await env.DB.prepare('SELECT COUNT(*) AS rows FROM jf_media_items').first<{ rows: number }>()).toEqual(tables)
})
