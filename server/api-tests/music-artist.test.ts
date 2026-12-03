import { env } from 'cloudflare:test'
import { app } from '@server/app'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sessionCookie, sessionInsert } from './sessions'

afterEach(() => vi.unstubAllGlobals())

const MBID = 'a74b1b7f-71a5-4011-9441-d0b5e4122711'
const ARTIST_KEY = encodeURIComponent(`musicbrainz:artist:${MBID}`)
const SUMMARY = 'Radiohead are an English rock band formed in Abingdon, Oxfordshire, in 1985.'

async function signIn(): Promise<string> {
  const token = crypto.randomUUID()
  const now = new Date().toISOString()
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO users
        (id, name, email, role, disabled, issuer, subject, identity_bound_at, created_at, updated_at)
       VALUES (?, 'Admin', ?, 'admin', 0, ?, ?, ?, ?, ?)`,
    ).bind(
      'admin-user',
      'admin@airkino.test',
      'https://issuer.airkino.test',
      'admin-subject',
      now,
      Date.now(),
      Date.now(),
    ),
    sessionInsert(env.DB, 'admin-user', token),
  ])
  return await sessionCookie(token)
}

function request(path: string, cookie: string, origin: string, init?: RequestInit) {
  const headers = new Headers(init?.headers)
  headers.set('cookie', cookie)
  if (init?.body) headers.set('content-type', 'application/json')
  return app.fetch(new Request(`https://airkino.test${path}`, { ...init, headers }), {
    ...env,
    AIRMETA_ORIGIN: origin,
  })
}

/** AirMeta, listing `providers`, with MusicBrainz knowing Radiohead and the profile sources answering by `profile`. */
function airmeta(providers: string[], profile: (url: URL) => Response | undefined) {
  const read = async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(input.toString())
    if (url.pathname === '/v1/batch') {
      const { requests } = JSON.parse(String(init?.body)) as { requests: { path: string }[] }
      const responses = await Promise.all(
        requests.map(async ({ path }) => {
          const answer = await read(new URL(path, url.origin))
          return { status: answer.status, body: await answer.json().catch(() => null) }
        }),
      )
      return Response.json({ responses })
    }
    if (url.pathname === '/v1/providers') {
      return Response.json({ providers: providers.map((id) => ({ id, basePath: `/v1/${id}` })) })
    }
    if (url.pathname === `/v1/musicbrainz/artist/${MBID}`) {
      return Response.json({
        id: MBID,
        name: 'Radiohead',
        type: 'Group',
        country: 'GB',
        'life-span': { begin: '1991' },
        genres: [{ name: 'alternative rock', count: 9 }],
        relations: [
          { type: 'free streaming', url: { resource: 'https://www.deezer.com/artist/399' } },
          { type: 'wikidata', url: { resource: 'https://www.wikidata.org/wiki/Q44190' } },
        ],
      })
    }
    if (url.pathname === '/v1/musicbrainz/release-group') return Response.json({ 'release-groups': [] })
    return profile(url) ?? new Response('not found', { status: 404 })
  }
  vi.stubGlobal('fetch', vi.fn(read))
}

async function useMusicBrainzThroughAirMeta(cookie: string, origin: string) {
  const created = await request('/api/media-sources', cookie, origin, {
    method: 'POST',
    body: JSON.stringify({ kind: 'musicbrainz', mode: 'managed', credentials: {}, options: {}, enabled: true }),
  })
  expect(created.status).toBe(201)
}

describe('artist page profile', () => {
  it("shows the artist's Deezer photo, fanart.tv background and English Wikipedia summary read through AirMeta [spec: music/artist-profile]", async () => {
    const origin = 'https://airmeta-artist.airkino.test'
    const cookie = await signIn()
    airmeta(['musicbrainz', 'coverartarchive', 'deezer', 'fanart', 'wikidata', 'wikipedia'], (url) => {
      if (url.pathname === `/v1/fanart/music/${MBID}`) {
        return Response.json({ artistbackground: [{ url: 'https://fanart/radiohead-wide.jpg', likes: '3' }] })
      }
      if (url.pathname === '/v1/deezer/artist/399') {
        return Response.json({ id: 399, name: 'Radiohead', nb_fan: 3e6, picture_xl: 'https://cdn/radiohead.jpg' })
      }
      if (url.pathname === '/v1/wikidata/wiki/Special:EntityData/Q44190.json') {
        return Response.json({ entities: { Q44190: { sitelinks: { enwiki: { title: 'Radiohead' } } } } })
      }
      if (url.pathname === '/v1/wikipedia/page/summary/Radiohead') {
        return Response.json({
          type: 'standard',
          extract: SUMMARY,
          content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Radiohead' } },
        })
      }
    })
    await useMusicBrainzThroughAirMeta(cookie, origin)

    const response = await request(`/api/catalog/artists/${ARTIST_KEY}`, cookie, origin)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      name: 'Radiohead',
      photoUrl: 'https://cdn/radiohead.jpg',
      backgroundUrl: 'https://fanart/radiohead-wide.jpg',
      biography: { summary: SUMMARY, url: 'https://en.wikipedia.org/wiki/Radiohead' },
    })
  })

  it('opens the artist page without a photo or biography when the sources do not know the artist or AirMeta does not list them [spec: music/artist-profile-partial]', async () => {
    const cookie = await signIn()
    const knownNowhere = 'https://airmeta-unknown.airkino.test'
    airmeta(['musicbrainz', 'coverartarchive', 'deezer', 'wikidata', 'wikipedia'], (url) =>
      url.pathname.startsWith('/v1/deezer/') ? new Response('upstream down', { status: 502 }) : undefined,
    )
    await useMusicBrainzThroughAirMeta(cookie, knownNowhere)
    const unknown = await request(`/api/catalog/artists/${ARTIST_KEY}`, cookie, knownNowhere)
    expect(unknown.status).toBe(200)
    expect(await unknown.json()).toMatchObject({ name: 'Radiohead', photoUrl: null, biography: null })

    const unlisted = 'https://airmeta-unlisted.airkino.test'
    airmeta(['musicbrainz', 'coverartarchive'], () => {
      throw new Error('a source AirMeta does not list was read')
    })
    const bare = await request(`/api/catalog/artists/${ARTIST_KEY}`, cookie, unlisted)
    expect(bare.status).toBe(200)
    expect(await bare.json()).toMatchObject({ name: 'Radiohead', photoUrl: null, biography: null })
  })
})
