import { signInstanceProof as signProof } from '@server/modules/platform/gateways/cloud'
import { decodeJwt, decodeProtectedHeader, exportJWK, generateKeyPair, importJWK, jwtVerify, SignJWT } from 'jose'
import { expect, it, vi } from 'vitest'
import { createTvmazeAirTimes } from '../providers/tvmaze'
import { AIRMETA_ORIGIN, createAirMetaTransport } from './airmeta-transport'
import { createMetadataCloud } from './metadata-cloud'

const origin = AIRMETA_ORIGIN
const instanceId = '01900000-0000-7000-8000-000000000001'
const license = (certificate: string) => ({
  id: 'license-1',
  edition: 'plus',
  status: 'active',
  entitlements: [],
  limits: {},
  certificate,
})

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
  const registration = vi.fn(async () => ({ instanceId, license: license(credential) }))
  const transport = createAirMetaTransport(origin, registration, { signProof, send, now: () => 1_000_000 })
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

  const expired = createAirMetaTransport(origin, registration, { signProof, send, now: () => 2_000_000 })
  await expired.fetch(`${origin}/v1/providers`)
  const expiredHeaders = new Headers(send.mock.lastCall?.[1]?.headers)
  expect(expiredHeaders.get('X-Airkino-Instance-Id')).toBe(instanceId)
  expect(expiredHeaders.get('Authorization')).toBeNull()

  const fresh = createAirMetaTransport(origin, async () => null, { signProof, send })
  await fresh.fetch(`${origin}/v1/providers`)
  expect(send.mock.lastCall?.[1]).toBeUndefined()

  const alternate = 'https://airmeta.test'
  await createAirMetaTransport(alternate, registration, { signProof, send, now: () => 1_000_000 }).fetch(
    `${alternate}/v1/providers`,
  )
  expect(new Headers(send.mock.lastCall?.[1]?.headers).get('Authorization')).toBeNull()
})

it('keeps the instance ID on AirMeta redirects and drops malformed credentials', async () => {
  const send = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: '/v1/douban/subject/2' } }))
    .mockResolvedValueOnce(Response.json({ id: 2 }))
  try {
    const transport = createAirMetaTransport(origin, async () => ({ instanceId, license: license('invalid') }), {
      signProof,
    })
    await expect(transport.fetch(`${origin}/v1/douban/isbn/123`)).resolves.toMatchObject({ status: 200 })
    expect(send.mock.calls.map(([input]) => String(input))).toEqual([
      `${origin}/v1/douban/isbn/123`,
      `${origin}/v1/douban/subject/2`,
    ])
    for (const [, init] of send.mock.calls) {
      const headers = new Headers(init?.headers)
      expect(headers.get('X-Airkino-Instance-Id')).toBe(instanceId)
      expect(headers.get('Authorization')).toBeNull()
    }
  } finally {
    send.mockRestore()
  }
})

it('stops an AirMeta redirect loop', async () => {
  const url = `${origin}/v1/redirect-loop`
  const send = vi.fn<typeof fetch>(async () => Response.redirect(url))
  const transport = createAirMetaTransport(origin, async () => ({ instanceId, license: null }), { signProof, send })
  await expect(transport.fetch(url)).rejects.toThrow('Too many AirMeta redirects.')
  expect(send).toHaveBeenCalledTimes(21)
})

it('signs requests and same-origin redirects using the stored key without a license [spec: airmeta-rate-limit/signed-request]', async () => {
  const { privateKey, publicKey } = await generateKeyPair('EdDSA', { extractable: true })
  const privateJwk = (await exportJWK(privateKey)) as JsonWebKey
  const signouts = [
    new Response(null, { status: 302, headers: { Location: '/v1/books/redirected' } }),
    Response.redirect('https://upstream.test/book'),
    new Response(null),
    new Response(null),
  ]
  const send = vi.fn<typeof fetch>(async () => signouts.shift() ?? new Response(null))
  const registration = async () => ({ instanceId, license: null, privateJwk })
  const transport = createAirMetaTransport(origin, registration, { signProof, send })
  await transport.fetch(`${origin}/v1/books/search?q=example`)
  await transport.fetch(`${origin}/v1/batch`, { method: 'POST' })

  const headers = send.mock.calls.map(([, options]) => new Headers(options?.headers))
  const proofs = []
  for (const [index, path, method] of [
    [0, '/v1/books/search', 'GET'],
    [1, '/v1/books/redirected', 'GET'],
    [3, '/v1/batch', 'POST'],
  ] as const) {
    const proof = headers[index].get('DPoP') ?? ''
    const { jwk, typ } = decodeProtectedHeader(proof)
    expect(typ).toBe('dpop+jwt')
    expect(jwk).toEqual(await exportJWK(publicKey))
    expect(jwk).not.toHaveProperty('d')
    await expect(jwtVerify(proof, await importJWK(jwk ?? {}, 'EdDSA'))).resolves.toMatchObject({
      payload: { htu: origin + path, htm: method, jti: expect.any(String), iat: expect.any(Number) },
    })
    proofs.push(decodeJwt(proof).jti)
    expect(headers[index].get('Authorization')).toBeNull()
    expect(headers[index].get('X-Airkino-Instance-Id')).toBe(instanceId)
  }
  expect(new Set(proofs).size).toBe(3)
  expect(headers[2].get('DPoP')).toBeNull()
  expect(headers[2].get('X-Airkino-Instance-Id')).toBeNull()

  const certificate = await new SignJWT({ exp: Math.floor(Date.now() / 1000) + 60 })
    .setProtectedHeader({ alg: 'HS256' })
    .sign(new Uint8Array(32))
  const licensed = createAirMetaTransport(
    origin,
    async () => ({ ...(await registration()), license: license(certificate) }),
    { signProof, send },
  )
  await licensed.fetch(`${origin}/v1/providers`)
  const licensedHeaders = new Headers(send.mock.lastCall?.[1]?.headers)
  expect(licensedHeaders.get('DPoP')).toBeTruthy()
  expect(licensedHeaders.get('Authorization')).toBeNull()

  // A key that could not be read is left out of the registration, and the request goes unsigned.
  const unreadable = createAirMetaTransport(origin, async () => ({ instanceId, license: null }), { signProof, send })
  await unreadable.fetch(`${origin}/v1/providers`)
  const fallback = new Headers(send.mock.lastCall?.[1]?.headers)
  expect(fallback.get('DPoP')).toBeNull()
  expect(fallback.get('X-Airkino-Instance-Id')).toBe(instanceId)
})
