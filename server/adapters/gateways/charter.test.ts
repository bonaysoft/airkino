import { CharterUnauthorizedError, CharterUnavailableError } from '@server/usecases/ports'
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
