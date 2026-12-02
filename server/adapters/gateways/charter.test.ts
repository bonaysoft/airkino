import { CharterRefusedError, CharterUnauthorizedError, CharterUnavailableError } from '@server/usecases/ports'
import { describe, expect, it } from 'vitest'
import { createFakeCharter, FREE_HOSTED_LIMITS } from '../../../scripts/fake-charter/charter'
import { CHARTER_ORIGIN, charterPages, createCharter } from './charter'

const ORIGIN = 'https://charter.test'
const INPUT = { instanceUrl: 'https://airkino.test', version: '1.0.0' }
const ACCOUNT = { id: 'acc_1', name: 'Saltbo' }

function setup() {
  const fake = createFakeCharter({ origin: ORIGIN })
  const charter = createCharter(ORIGIN, async (input, init) => fake.handle(new Request(input, init)))
  return { fake, charter }
}

describe('Charter gateway', () => {
  it('registers anonymously, claims an account, syncs its services and license, then attaches with the instance key alone', async () => {
    const { fake, charter } = setup()
    const key = await charter.generateKey()
    expect(key.privateJwk).toMatchObject({ kty: 'OKP', crv: 'Ed25519', d: expect.any(String) })

    const { instanceId } = await charter.register(key, INPUT)
    expect(fake.instances.get(instanceId)).toMatchObject({ keyThumbprint: key.thumbprint, productLine: 'airkino' })
    expect(await charter.register(key, INPUT)).toEqual({ instanceId })
    expect(await charter.sync(key, INPUT)).toEqual({ instanceId, account: null, services: [], license: null })

    const claim = await charter.claim(key)
    expect(claim).toEqual({
      userCode: expect.stringMatching(/^[A-Z]{4}-[A-Z]{4}$/u),
      verificationUri: `${ORIGIN}/claim`,
      verificationUriComplete: `${ORIGIN}/claim?code=${encodeURIComponent(claim.userCode)}`,
      expiresIn: 900,
    })
    fake.approveClaim(claim.userCode, ACCOUNT)
    expect(await charter.sync(key, INPUT)).toEqual({
      instanceId,
      account: ACCOUNT,
      services: [{ key: 'hosted_download', endpoint: fake.serviceEndpoint, limits: FREE_HOSTED_LIMITS }],
      license: null,
    })
    const claimed = charter.claim(key)
    await expect(claimed).rejects.toBeInstanceOf(CharterRefusedError)
    await expect(claimed).rejects.toMatchObject({ reason: 'instance-claimed' })

    fake.grant(instanceId)
    const { license } = await charter.sync(key, INPUT)
    expect(license).toMatchObject({ edition: 'pro', entitlements: ['pro'], certificate: expect.any(String) })

    const attachment = await charter.attach(key, `${fake.serviceEndpoint}/`, {
      ...INPUT,
      joinUrl: 'https://airkino.test/api/downloaders/joins',
      downloaderId: 'dl-1',
      joinCode: 'akj_code',
    })
    expect(attachment).toEqual({ attachmentId: expect.stringMatching(/^att_/u), status: 'pending' })
    expect(fake.attachmentRequests).toMatchObject([{ downloaderId: 'dl-1', joinCode: 'akj_code' }])
  })

  it('reports an unknown key as unauthorized, a refused attachment by its reason, and anything else as unavailable', async () => {
    const { fake, charter } = setup()
    const key = await charter.generateKey()
    await expect(charter.sync(key, INPUT)).rejects.toBeInstanceOf(CharterUnauthorizedError)
    await expect(charter.claim(key)).rejects.toBeInstanceOf(CharterUnauthorizedError)

    const { instanceId } = await charter.register(key, INPUT)
    const attachInput = { ...INPUT, joinUrl: 'https://airkino.test/api/downloaders/joins', downloaderId: 'dl-1' }
    await expect(charter.attach(key, fake.serviceEndpoint, attachInput)).rejects.toMatchObject({
      name: 'CharterRefusedError',
      reason: 'account-required',
    })
    fake.connect(instanceId, ACCOUNT)
    fake.exhaust(ACCOUNT.id)
    await expect(charter.attach(key, fake.serviceEndpoint, attachInput)).rejects.toMatchObject({
      reason: 'quota-exhausted',
      message: "The account's hosted download allowance is used up.",
    })
    fake.exhaust(ACCOUNT.id, false)
    const mismatch = charter.attach(key, fake.serviceEndpoint, { ...attachInput, instanceUrl: 'https://other.test' })
    await expect(mismatch).rejects.toBeInstanceOf(CharterUnavailableError)
    await expect(mismatch).rejects.toThrow(/403.*not the registered instance URL/u)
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

  it('takes a refusal only with the status Charter gives it, and leaves out a service it cannot read', async () => {
    const key = await setup().charter.generateKey()
    const problem = (code: string, status: number) =>
      createCharter(ORIGIN, async () => Response.json({ type: `https://charter.test/problems/${code}` }, { status }))
    await expect(problem('quota-exhausted', 500).register(key, INPUT)).rejects.toBeInstanceOf(CharterUnavailableError)
    await expect(problem('quota-exhausted', 403).register(key, INPUT)).rejects.toBeInstanceOf(CharterRefusedError)
    await expect(problem('instance-claimed', 403).register(key, INPUT)).rejects.toBeInstanceOf(CharterUnavailableError)

    const hosted = { key: 'hosted_download', endpoint: `${ORIGIN}/v1/hosted-download`, limits: {} }
    const mixed = createCharter(ORIGIN, async () =>
      Response.json({
        instanceId: 'ins_1',
        account: ACCOUNT,
        services: [{ key: 'future_thing' }, hosted],
        license: null,
      }),
    )
    expect((await mixed.sync(key, INPUT)).services).toEqual([hosted])
  })

  it('is built in at cloud.tftt.cc, with its account and purchase pages under it [spec: hosted/built-in-charter]', () => {
    expect(CHARTER_ORIGIN).toBe('https://cloud.tftt.cc')
    expect(charterPages(CHARTER_ORIGIN)).toEqual({
      manageUrl: 'https://cloud.tftt.cc/instances',
      proPurchaseUrl: 'https://cloud.tftt.cc/billing',
      hostedPurchaseUrl: 'https://cloud.tftt.cc/billing',
    })
  })
})
