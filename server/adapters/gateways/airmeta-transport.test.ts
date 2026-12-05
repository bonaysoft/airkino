import { SignJWT } from 'jose'
import { expect, it, vi } from 'vitest'
import { createTvmazeAirTimes } from '../providers/tvmaze'
import { createAirMetaTransport } from './airmeta-transport'
import { createMetadataCloud } from './metadata-cloud'

const origin = 'https://airmeta.test'
const instanceId = '01900000-0000-7000-8000-000000000001'

it('identifies batch and direct metadata reads only to AirMeta [spec: airmeta-rate-limit/request-identity]', async () => {
  const credential = await new SignJWT({ sub: instanceId, exp: 2000 })
    .setProtectedHeader({ alg: 'HS256' })
    .sign(new Uint8Array(32))
  const send = vi.fn<typeof fetch>(async (input) => {
    const url = new URL(String(input))
    if (url.pathname === '/v1/batch') return Response.json({ responses: [] })
    if (url.pathname === '/v1/tvmaze/lookup/shows') return Response.redirect(`${origin}/v1/tvmaze/shows/2`)
    if (url.pathname === '/v1/tvmaze/shows/2/episodes') return Response.json([])
    if (url.pathname === '/v1/redirect') return Response.redirect('https://upstream.test/title')
    return Response.json({ id: 2 })
  })
  const registration = vi.fn(async () => ({ instanceId, metadataCredential: credential }))
  const transport = createAirMetaTransport(origin, registration, send, () => 1_000_000)
  const cloud = createMetadataCloud(origin, transport.fetch)
  await cloud.batch([{ provider: 'tvmaze', path: 'shows/2' }])
  const airTimes = createTvmazeAirTimes(transport)
  await airTimes.airTimes(`${origin}/v1/tvmaze`, { imdb: 'tt1234567', tvdb: null })
  await transport.fetch('https://upstream.test/title')
  await transport.fetch(`${origin}/v1/redirect`)
  const headers = send.mock.calls.map(([, init]) => new Headers(init?.headers))
  for (const index of [0, 1, 2, 4]) {
    expect(headers[index].get('X-Airkino-Instance-Id')).toBe(instanceId)
    expect(headers[index].get('Authorization')).toBe(`Bearer ${credential}`)
  }
  for (const index of [3, 5]) {
    expect(headers[index].get('X-Airkino-Instance-Id')).toBeNull()
    expect(headers[index].get('Authorization')).toBeNull()
  }
  expect(registration).toHaveBeenCalledTimes(1)

  const expired = createAirMetaTransport(origin, registration, send, () => 2_000_000)
  await expired.fetch(`${origin}/v1/providers`)
  const expiredHeaders = new Headers(send.mock.lastCall?.[1]?.headers)
  expect(expiredHeaders.get('X-Airkino-Instance-Id')).toBe(instanceId)
  expect(expiredHeaders.get('Authorization')).toBeNull()

  const fresh = createAirMetaTransport(origin, async () => null, send)
  await fresh.fetch(`${origin}/v1/providers`)
  expect(send.mock.lastCall?.[1]).toBeUndefined()
})
