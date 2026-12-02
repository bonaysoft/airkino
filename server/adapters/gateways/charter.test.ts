import { CharterLicenseCodeError, CharterUnauthorizedError, CharterUnavailableError } from '@server/usecases/ports'
import { describe, expect, it } from 'vitest'
import { createFakeCharter } from '../../../scripts/fake-charter/charter'
import { createCharter } from './charter'

const ORIGIN = 'https://charter.test'
const INPUT = { instanceUrl: 'https://airkino.test', version: '1.0.0' }

function setup() {
  const fake = createFakeCharter({ origin: ORIGIN })
  const charter = createCharter(ORIGIN, async (input, init) => fake.handle(new Request(input, init)))
  return { fake, charter }
}

describe('Charter gateway', () => {
  it('registers anonymously, syncs no license until one is granted, then attaches with the instance key alone', async () => {
    const { fake, charter } = setup()
    const key = await charter.generateKey()
    expect(key.privateJwk).toMatchObject({ kty: 'OKP', crv: 'Ed25519', d: expect.any(String) })

    const { instanceId } = await charter.register(key, INPUT)
    expect(fake.instances.get(instanceId)).toMatchObject({ keyThumbprint: key.thumbprint, productLine: 'airkino' })
    expect(await charter.register(key, INPUT)).toEqual({ instanceId })
    expect(await charter.sync(key, INPUT)).toEqual({ instanceId, license: null })

    fake.grant(instanceId)
    const { license } = await charter.sync(key, INPUT)
    expect(license).toMatchObject({
      edition: 'plus',
      entitlements: ['hosted_download'],
      services: [{ key: 'hosted_download', endpoint: fake.serviceEndpoint }],
      certificate: expect.any(String),
    })

    const attachment = await charter.attach(key, `${fake.serviceEndpoint}/`, {
      ...INPUT,
      joinUrl: 'https://airkino.test/api/downloaders/joins',
      downloaderId: 'dl-1',
      joinCode: 'akj_code',
    })
    expect(attachment).toEqual({ attachmentId: expect.stringMatching(/^att_/u), status: 'pending' })
    expect(fake.attachmentRequests).toMatchObject([{ downloaderId: 'dl-1', joinCode: 'akj_code' }])
  })

  it('activates a licence code, reports usage, and reads the ADR 0010 licence fields', async () => {
    const { fake, charter } = setup()
    const key = await charter.generateKey()
    const { instanceId } = await charter.register(key, INPUT)
    const code = fake.issueLicenseCode({
      edition: 'pro',
      entitlements: ['pro', 'hosted_download'],
      limits: { 'hosted_download.bytes_per_month': 300 },
      balances: { 'hosted_download.pack_bytes': 200 },
      holder: 'saltbo',
      grantedAt: '2026-12-02T08:00:00.000Z',
      hostedValidUntil: '2027-12-02T00:00:00.000Z',
    })
    const usage = { hostedDownload: { period: '2026-12', downloadedBytes: 5, uploadedBytes: 4 } }
    const { license } = await charter.activate(key, { ...INPUT, licenseCode: code, usage })
    expect(license).toMatchObject({
      edition: 'pro',
      entitlements: ['pro', 'hosted_download'],
      balances: { 'hosted_download.pack_bytes': 200 },
      holder: 'saltbo',
      grantedAt: '2026-12-02T08:00:00.000Z',
      services: [{ key: 'hosted_download', validUntil: '2027-12-02T00:00:00.000Z' }],
    })
    await charter.sync(key, { ...INPUT, usage })
    expect(fake.usageReports).toEqual([
      { instanceId, usage },
      { instanceId, usage },
    ])

    await expect(charter.activate(key, { ...INPUT, licenseCode: 'AK-PRO-NONE-0000' })).rejects.toMatchObject({
      reason: 'invalid',
    })
    const other = await charter.generateKey()
    await charter.register(other, INPUT)
    const used = charter.activate(other, { ...INPUT, licenseCode: code })
    await expect(used).rejects.toBeInstanceOf(CharterLicenseCodeError)
    await expect(used).rejects.toMatchObject({ reason: 'used' })
  })

  it('reports an unknown key as unauthorized and any other refusal as unavailable', async () => {
    const { fake, charter } = setup()
    const key = await charter.generateKey()
    await expect(charter.sync(key, INPUT)).rejects.toBeInstanceOf(CharterUnauthorizedError)

    await charter.register(key, INPUT)
    const attach = charter.attach(key, fake.serviceEndpoint, { ...INPUT, joinUrl: 'x', downloaderId: 'dl-1' })
    await expect(attach).rejects.toThrow(/403.*does not grant hosted_download/u)
    await expect(attach).rejects.toBeInstanceOf(CharterUnavailableError)
  })

  it('reports an unreachable Charter, a bare error and an unexpected body as unavailable', async () => {
    const key = await setup().charter.generateKey()
    const offline = createCharter(ORIGIN, async () => {
      throw new TypeError('fetch failed')
    })
    await expect(offline.register(key, INPUT)).rejects.toBeInstanceOf(CharterUnavailableError)

    const failing = createCharter(ORIGIN, async () => new Response('oops', { status: 500, statusText: 'Server Error' }))
    await expect(failing.register(key, INPUT)).rejects.toThrow(/500.*Server Error/u)

    const titled = createCharter(ORIGIN, async () => Response.json({ title: 'Busy' }, { status: 503 }))
    await expect(titled.register(key, INPUT)).rejects.toThrow(/503.*Busy/u)

    const odd = createCharter(ORIGIN, async () => Response.json({ unexpected: true }))
    await expect(odd.sync(key, INPUT)).rejects.toThrow(/not as expected/u)

    const bare = createCharter(ORIGIN, async () => new Response(null, { status: 401 }))
    await expect(bare.sync(key, INPUT)).rejects.toThrow('Charter does not know the instance key.')
  })
})
