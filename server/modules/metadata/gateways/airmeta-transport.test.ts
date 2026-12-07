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

it('identifies batch and direct metadata reads only to AirMeta [spec: metadata/instance-identified-only-to-airmeta]', async () => {
  const credential = await new SignJWT({ sub: instanceId, exp: 2000 })
    .setProtectedHeader({ alg: 'HS256' })
    .sign(new Uint8Array(32))
  const send = vi.fn<typeof fetch>(async (input) => {
    const url = new URL(String(input))
    if (url.pathname === '/api/system/batch-reads') return Response.json({ responses: [] }, { status: 201 })
    if (url.pathname === '/api/mirrors/tvmaze/lookup/shows')
      return Response.redirect(`${origin}/api/mirrors/tvmaze/shows/2`)
    if (url.pathname === '/api/mirrors/tvmaze/shows/2/episodes') return Response.json([])
    if (url.pathname === '/api/redirect') return Response.redirect('https://upstream.test/title')
    return Response.json({ id: 2 })
  })
  const registration = vi.fn(async () => ({ instanceId, license: license(credential) }))
  const transport = createAirMetaTransport(origin, registration, { signProof, send, now: () => 1_000_000 })
  const cloud = createMetadataCloud(origin, transport.fetch)
  await cloud.batch([{ provider: 'tvmaze', path: 'shows/2' }])
  const airTimes = createTvmazeAirTimes(transport)
  await airTimes.airTimes(`${origin}/api/mirrors/tvmaze`, { imdb: 'tt1234567', tvdb: null })
  await transport.fetch('https://upstream.test/title')
  await transport.fetch(`${origin}/api/redirect`)
  const headers = send.mock.calls.map(([, init]) => new Headers(init?.headers))
  for (const index of [0, 1, 2, 4]) {
    expect(headers[index].get('X-Instance-Id')).toBe(instanceId)
    expect(headers[index].get('Authorization')).toBe(`Bearer ${credential}`)
  }
  for (const index of [3, 5]) {
    expect(headers[index].get('X-Instance-Id')).toBeNull()
    expect(headers[index].get('Authorization')).toBeNull()
  }
  expect(registration).toHaveBeenCalledTimes(1)

  const expired = createAirMetaTransport(origin, registration, { signProof, send, now: () => 2_000_000 })
  await expired.fetch(`${origin}/api/mirrors/providers`)
  const expiredHeaders = new Headers(send.mock.lastCall?.[1]?.headers)
  expect(expiredHeaders.get('X-Instance-Id')).toBe(instanceId)
  expect(expiredHeaders.get('Authorization')).toBeNull()

  const fresh = createAirMetaTransport(origin, async () => null, { signProof, send })
  await fresh.fetch(`${origin}/api/mirrors/providers`)
  expect(send.mock.lastCall?.[1]).toBeUndefined()

  const alternate = 'https://airmeta.test'
  await createAirMetaTransport(alternate, registration, { signProof, send, now: () => 1_000_000 }).fetch(
    `${alternate}/api/mirrors/providers`,
  )
  expect(new Headers(send.mock.lastCall?.[1]?.headers).get('Authorization')).toBeNull()
})

it('keeps the instance ID on AirMeta redirects and drops malformed credentials', async () => {
  const send = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: '/api/mirrors/douban/subject/2' } }))
    .mockResolvedValueOnce(Response.json({ id: 2 }))
  try {
    const transport = createAirMetaTransport(origin, async () => ({ instanceId, license: license('invalid') }), {
      signProof,
    })
    await expect(transport.fetch(`${origin}/api/mirrors/douban/isbn/123`)).resolves.toMatchObject({ status: 200 })
    expect(send.mock.calls.map(([input]) => String(input))).toEqual([
      `${origin}/api/mirrors/douban/isbn/123`,
      `${origin}/api/mirrors/douban/subject/2`,
    ])
    for (const [, init] of send.mock.calls) {
      const headers = new Headers(init?.headers)
      expect(headers.get('X-Instance-Id')).toBe(instanceId)
      expect(headers.get('Authorization')).toBeNull()
    }
  } finally {
    send.mockRestore()
  }
})

it('stops an AirMeta redirect loop', async () => {
  const url = `${origin}/api/redirect-loop`
  const send = vi.fn<typeof fetch>(async () => Response.redirect(url))
  const transport = createAirMetaTransport(origin, async () => ({ instanceId, license: null }), { signProof, send })
  await expect(transport.fetch(url)).rejects.toThrow('Too many AirMeta redirects.')
  expect(send).toHaveBeenCalledTimes(21)
})

it('signs requests and same-origin redirects using the stored key without a license [spec: metadata/instance-identified-only-to-airmeta]', async () => {
  const { privateKey, publicKey } = await generateKeyPair('EdDSA', { extractable: true })
  const privateJwk = (await exportJWK(privateKey)) as JsonWebKey
  const signouts = [
    new Response(null, { status: 302, headers: { Location: '/api/books/redirected' } }),
    Response.redirect('https://upstream.test/book'),
    new Response(null),
    new Response(null),
  ]
  const send = vi.fn<typeof fetch>(async () => signouts.shift() ?? new Response(null))
  const registration = async () => ({ instanceId, license: null, privateJwk })
  const transport = createAirMetaTransport(origin, registration, { signProof, send })
  await transport.fetch(`${origin}/api/books/works?q=example`)
  await transport.fetch(`${origin}/api/system/batch-reads`, { method: 'POST' })

  const headers = send.mock.calls.map(([, options]) => new Headers(options?.headers))
  const proofs = []
  for (const [index, path, method] of [
    [0, '/api/books/works', 'GET'],
    [1, '/api/books/redirected', 'GET'],
    [3, '/api/system/batch-reads', 'POST'],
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
    expect(headers[index].get('X-Instance-Id')).toBe(instanceId)
  }
  expect(new Set(proofs).size).toBe(3)
  expect(headers[2].get('DPoP')).toBeNull()
  expect(headers[2].get('X-Instance-Id')).toBeNull()

  const certificate = await new SignJWT({ exp: Math.floor(Date.now() / 1000) + 60 })
    .setProtectedHeader({ alg: 'HS256' })
    .sign(new Uint8Array(32))
  const licensed = createAirMetaTransport(
    origin,
    async () => ({ ...(await registration()), license: license(certificate) }),
    { signProof, send },
  )
  await licensed.fetch(`${origin}/api/mirrors/providers`)
  const licensedHeaders = new Headers(send.mock.lastCall?.[1]?.headers)
  expect(licensedHeaders.get('DPoP')).toBeTruthy()
  expect(licensedHeaders.get('Authorization')).toBeNull()

  const unreadable = createAirMetaTransport(origin, async () => ({ instanceId, license: null }), { signProof, send })
  await unreadable.fetch(`${origin}/api/mirrors/providers`)
  const fallback = new Headers(send.mock.lastCall?.[1]?.headers)
  expect(fallback.get('DPoP')).toBeNull()
  expect(fallback.get('X-Instance-Id')).toBe(instanceId)
})
