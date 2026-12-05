import { env } from 'cloudflare:test'
import { app } from '@server/app'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sessionCookie, sessionInsert } from './sessions'

afterEach(() => vi.unstubAllGlobals())

const MBID = 'a74b1b7f-71a5-4011-9441-d0b5e4122711'
const ALBUM_MBID = 'b1392450-e666-3926-a536-22c65f834433'
const ALBUMS_PATH = `/v1/artists/${MBID}/albums`
const FALLBACK = `https://coverartarchive.org/release-group/${ALBUM_MBID}/front`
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

/** AirMeta listing providers and serving composed Radiohead metadata. */
function airmeta(providers: string[], profile: (url: URL) => Response | undefined) {
  const read = async (input: string | URL): Promise<Response> => {
    const url = new URL(input.toString())
    if (url.pathname === '/v1/providers') {
      return Response.json({ providers: providers.map((id) => ({ id, basePath: `/v1/${id}` })) })
    }
    if (url.pathname === `/v1/artists/${MBID}`) {
      return (
        profile(url) ??
        Response.json({
          mbid: MBID,
          requestedId: MBID,
          name: 'Radiohead',
          type: 'Group',
          country: 'GB',
          disambiguation: null,
          beginYear: 1991,
          endYear: null,
          genres: ['alternative rock'],
          imageUrl: null,
          thumbnailUrl: null,
          imageSource: null,
          backgroundUrl: null,
          biography: null,
          links: { deezerId: null, wikidataId: null },
          degraded: false,
        })
      )
    }
    if (url.pathname === `/v1/artists/${MBID}/similar`) {
      return Response.json({
        mbid: MBID,
        requestedId: MBID,
        degraded: false,
        items: [{ mbid: null, deezerId: '1', name: 'Other artist', imageUrl: null, thumbnailUrl: null }],
      })
    }
    if (url.pathname === ALBUMS_PATH) {
      return (
        profile(url) ??
        Response.json({
          artist: { mbid: MBID, name: 'Radiohead', imageUrl: null, deezerId: null },
          items: [
            {
              releaseGroup: ALBUM_MBID,
              title: 'OK Computer',
              artist: 'Radiohead',
              primaryType: 'album',
              firstReleaseDate: '1997-05-21',
              imageUrl: null,
              thumbnailUrl: null,
              fallbackImageUrl: FALLBACK,
              coverSource: null,
              deezer: null,
            },
          ],
        })
      )
    }
    return profile(url) ?? new Response('not found', { status: 404 })
  }
  const fetch = vi.fn(read)
  vi.stubGlobal('fetch', fetch)
  return fetch
}

async function useMusicBrainzThroughAirMeta(cookie: string, origin: string) {
  const created = await request('/api/media-sources', cookie, origin, {
    method: 'POST',
    body: JSON.stringify({ kind: 'musicbrainz', mode: 'managed', credentials: {}, options: {}, enabled: true }),
  })
  expect(created.status).toBe(201)
}

describe('artist page profile', () => {
  it("shows the artist's Deezer photo, fanart.tv background and English Wikipedia summary read through AirMeta [spec: music/artist-profile] [spec: music/artist-discography] [spec: music/official-artwork]", async () => {
    const origin = 'https://airmeta-artist.airkino.test'
    const cookie = await signIn()
    const fetch = airmeta(['musicbrainz', 'coverartarchive', 'deezer', 'fanart', 'wikidata', 'wikipedia'], (url) => {
      if (url.pathname === `/v1/artists/${MBID}`) {
        return Response.json({
          mbid: MBID,
          requestedId: MBID,
          name: 'Radiohead',
          type: 'Group',
          country: 'GB',
          disambiguation: null,
          beginYear: 1991,
          endYear: null,
          genres: ['alternative rock'],
          imageUrl: 'https://cdn/radiohead.jpg',
          thumbnailUrl: null,
          imageSource: 'deezer',
          backgroundUrl: 'https://fanart/radiohead-wide.jpg',
          biography: { summary: SUMMARY, url: 'https://en.wikipedia.org/wiki/Radiohead', language: 'en' },
          links: { deezerId: '399', wikidataId: 'Q44190' },
          degraded: false,
        })
      }
      if (url.pathname === ALBUMS_PATH) {
        return Response.json({
          artist: { mbid: MBID, name: 'Radiohead', imageUrl: 'https://cdn/radiohead.jpg', deezerId: '399' },
          items: [
            {
              releaseGroup: ALBUM_MBID,
              title: 'OK Computer',
              artist: 'Radiohead',
              primaryType: 'album',
              firstReleaseDate: '1997-05-21',
              imageUrl: 'https://cdn/ok-large.jpg',
              thumbnailUrl: 'https://cdn/ok-small.jpg',
              fallbackImageUrl: null,
              coverSource: 'deezer',
              deezer: { albumId: '123' },
            },
          ],
        })
      }
    })
    await useMusicBrainzThroughAirMeta(cookie, origin)

    fetch.mockClear()
    const response = await request(`/api/catalog/artists/${ARTIST_KEY}`, cookie, origin)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      name: 'Radiohead',
      similarArtists: [{ name: 'Other artist', mbid: null }],
      photoUrl: 'https://cdn/radiohead.jpg',
      backgroundUrl: 'https://fanart/radiohead-wide.jpg',
      biography: { summary: SUMMARY, url: 'https://en.wikipedia.org/wiki/Radiohead' },
      albums: [
        {
          mediaKey: `musicbrainz:release-group:${ALBUM_MBID}`,
          coverArt: { frontUrl: 'https://cdn/ok-large.jpg', frontThumbnailUrl: 'https://cdn/ok-small.jpg' },
        },
      ],
    })
    const paths = fetch.mock.calls.map(([input]) => new URL(input.toString()).pathname)
    expect(paths.filter((path) => path === ALBUMS_PATH)).toHaveLength(1)
    expect(paths.some((path) => /release-group|\/v1\/deezer\/|\/v1\/coverartarchive\//.test(path))).toBe(false)
  })

  it('reports a composed albums rate limit as metadata-busy', async () => {
    const cookie = await signIn()
    const origin = 'https://airmeta-artist-busy.airkino.test'
    airmeta(['musicbrainz'], (url) =>
      url.pathname === ALBUMS_PATH ? new Response(null, { status: 429, headers: { 'Retry-After': '30' } }) : undefined,
    )
    await useMusicBrainzThroughAirMeta(cookie, origin)

    const response = await request(`/api/catalog/artists/${ARTIST_KEY}`, cookie, origin)
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ type: 'https://airkino.test/problems/metadata-busy' })
  })

  it('opens the artist page without a photo or biography when the sources do not know the artist or AirMeta does not list them [spec: music/artist-profile-partial]', async () => {
    const cookie = await signIn()
    const knownNowhere = 'https://airmeta-unknown.airkino.test'
    airmeta(['musicbrainz', 'coverartarchive', 'deezer', 'wikidata', 'wikipedia'], () => undefined)
    await useMusicBrainzThroughAirMeta(cookie, knownNowhere)
    const unknown = await request(`/api/catalog/artists/${ARTIST_KEY}`, cookie, knownNowhere)
    expect(unknown.status).toBe(200)
    expect(await unknown.json()).toMatchObject({
      name: 'Radiohead',
      photoUrl: null,
      biography: null,
      albums: [{ coverArt: { frontUrl: null, frontThumbnailUrl: null }, fallbackImageUrl: FALLBACK }],
    })

    const unlisted = 'https://airmeta-unlisted.airkino.test'
    airmeta(['musicbrainz', 'coverartarchive'], (url) => {
      if (url.pathname === ALBUMS_PATH || url.pathname === `/v1/artists/${MBID}`) return undefined
      throw new Error('a source AirMeta does not list was read')
    })
    const bare = await request(`/api/catalog/artists/${ARTIST_KEY}`, cookie, unlisted)
    expect(bare.status).toBe(200)
    expect(await bare.json()).toMatchObject({ name: 'Radiohead', photoUrl: null, biography: null })
  })
})
