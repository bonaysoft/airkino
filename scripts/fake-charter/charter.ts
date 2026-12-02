// A test double of Charter (ADR 0008 Contract 4 and 5, as ADR 0011 amends them): instance
// registration, claims by an account, license sync and hosted-download attachments, each
// authenticated by a DPoP proof (RFC 9449) of the instance key alone. An instance belongs to no
// account and holds no license until the double says so. An account holds the free allowance of
// hosted download while it owns an instance. It uses only Web APIs and jose, so the api tests serve
// it as their outbound fetch and `serve.ts` runs it locally.

import { base64url, calculateJwkThumbprint, decodeProtectedHeader, generateKeyPair, importJWK, jwtVerify, SignJWT } from 'jose'

export interface FakeCharterOptions {
  origin: string
  clock?: () => number
}

export interface RecordedRegistration {
  instanceId: string
  keyThumbprint: string
  productLine: string
  instanceUrl: string
  version: string
}

export interface RecordedAttachment {
  attachmentId: string
  instanceId: string
  keyThumbprint: string
  instanceUrl: string
  joinUrl: string
  downloaderId: string
  joinCode?: string
}

/** A license as the double holds it: it names the edition and unlocks features. */
export interface FakeLicense {
  id: string
  edition: string
  entitlements: string[]
  limits?: Record<string, number>
}

export interface FakeAccount {
  id: string
  name: string
}

interface Instance extends RecordedRegistration {
  account: FakeAccount | null
  license: FakeLicense | null
}

interface Claim {
  instanceId: string
  expiresAt: number
}

const PROOF_SKEW_SECONDS = 60
const CLAIM_TTL_SECONDS = 900
const HOSTED_DOWNLOAD = 'hosted_download'
/** The free allowance of hosted download every account holds while it owns an instance. */
export const FREE_HOSTED_LIMITS = {
  'hosted_download.bytes_per_month': 107374182400,
  'hosted_download.concurrent_tasks': 2,
}

export function createFakeCharter({ origin, clock = Date.now }: FakeCharterOptions) {
  const instances = new Map<string, Instance>()
  const claims = new Map<string, Claim>()
  const seenProofs = new Set<string>()
  const attachmentRequests: RecordedAttachment[] = []
  /** Accounts whose hosted-download allowance is replaced: by other limits, or by none at all. */
  const hostedLimits = new Map<string, Record<string, number> | null>()
  /** Accounts whose allowance is used up for the month. */
  const exhausted = new Set<string>()
  const signingKey = generateKeyPair('EdDSA', { crv: 'Ed25519' })
  const serviceEndpoint = `${origin}/v1/hosted-download`

  function byThumbprint(thumbprint: string) {
    for (const instance of instances.values()) if (instance.keyThumbprint === thumbprint) return instance
    return undefined
  }

  function instanceOf(instanceId: string) {
    const instance = instances.get(instanceId)
    if (!instance) throw new Error(`No instance ${instanceId}`)
    return instance
  }

  /** Verifies the request's DPoP proof and returns its key's thumbprint, or a problem response. */
  async function verifyProof(request: Request): Promise<string | Response> {
    const proof = request.headers.get('DPoP')
    if (!proof) return problem(401, 'invalid-dpop-proof', 'A DPoP proof is required.')
    if (request.headers.has('Authorization')) {
      return problem(400, 'unexpected-authorization', 'Charter calls carry no Authorization header.')
    }
    try {
      const header = decodeProtectedHeader(proof)
      if (header.typ !== 'dpop+jwt' || header.alg !== 'EdDSA' || !header.jwk) throw new Error('bad header')
      const jwk = header.jwk as { kty?: string; crv?: string; x?: string; d?: string }
      if (jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519' || !jwk.x || jwk.d) throw new Error('bad key')
      const { payload } = await jwtVerify(proof, await importJWK(header.jwk, 'EdDSA'), {
        typ: 'dpop+jwt',
        currentDate: new Date(clock()),
      })
      const now = Math.floor(clock() / 1000)
      const url = new URL(request.url)
      if (payload.htm !== request.method) throw new Error('htm')
      if (payload.htu !== `${url.origin}${url.pathname}`) throw new Error('htu')
      if (typeof payload.iat !== 'number' || Math.abs(payload.iat - now) > PROOF_SKEW_SECONDS) throw new Error('iat')
      if (typeof payload.jti !== 'string' || !payload.jti) throw new Error('jti')
      if ('ath' in payload) throw new Error('ath without a token')
      const thumbprint = await calculateJwkThumbprint({ kty: 'OKP', crv: 'Ed25519', x: jwk.x })
      const replayKey = `${thumbprint}:${payload.jti}`
      if (seenProofs.has(replayKey)) throw new Error('replay')
      seenProofs.add(replayKey)
      return thumbprint
    } catch (error) {
      return problem(401, 'invalid-dpop-proof', `The DPoP proof is invalid (${(error as Error).message}).`)
    }
  }

  /** The services the instance's account may use, with their effective limits. */
  function servicesOf(instance: Instance) {
    if (!instance.account) return []
    const limits = hostedLimits.has(instance.account.id) ? hostedLimits.get(instance.account.id) : FREE_HOSTED_LIMITS
    return limits ? [{ key: HOSTED_DOWNLOAD, endpoint: serviceEndpoint, limits }] : []
  }

  async function licenseOf(instance: Instance) {
    if (!instance.license) return null
    const { privateKey } = await signingKey
    const certificate = await new SignJWT({
      license_id: instance.license.id,
      product_line: instance.productLine,
      instance_url: instance.instanceUrl,
      edition: instance.license.edition,
      entitlements: instance.license.entitlements,
      cnf: { jkt: instance.keyThumbprint },
    })
      .setProtectedHeader({ typ: 'license+jwt', alg: 'EdDSA', kid: 'fake-charter-1' })
      .setIssuer(origin)
      .setSubject(instance.instanceId)
      .setIssuedAt(Math.floor(clock() / 1000))
      .setExpirationTime(Math.floor(clock() / 1000) + 30 * 24 * 3600)
      .sign(privateKey)
    return {
      id: instance.license.id,
      edition: instance.license.edition,
      status: 'active',
      entitlements: instance.license.entitlements,
      limits: instance.license.limits ?? {},
      refreshAfter: new Date(clock() + 6 * 3600_000).toISOString(),
      certificate,
    }
  }

  async function synced(instance: Instance) {
    return {
      instanceId: instance.instanceId,
      account: instance.account,
      services: servicesOf(instance),
      license: await licenseOf(instance),
    }
  }

  /** Gives the instance to the account, as approving its claim on Charter does. */
  function connect(instanceId: string, account: FakeAccount) {
    instanceOf(instanceId).account = account
  }

  /** Approves a pending claim by its user code, giving the instance to the account. */
  function approveClaim(userCode: string, account: FakeAccount) {
    const claim = claims.get(userCode)
    if (!claim || claim.expiresAt < clock()) throw new Error(`No pending claim ${userCode}`)
    claims.delete(userCode)
    connect(claim.instanceId, account)
  }

  async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const route = `${request.method} ${url.pathname}`

    if (route === 'GET /admin/instances') return json([...instances.values()])
    if (route === 'GET /admin/attachments') return json(attachmentRequests)
    const approval = url.pathname.match(/^\/admin\/claims\/([^/]+)\/approval$/u)
    if (approval && request.method === 'PUT') {
      const body = (await request.json().catch(() => ({}))) as Partial<FakeAccount>
      try {
        approveClaim(decodeURIComponent(approval[1] ?? ''), {
          id: body.id ?? `acc_${crypto.randomUUID()}`,
          name: body.name ?? 'Test account',
        })
      } catch (error) {
        return problem(404, 'claim-not-found', (error as Error).message)
      }
      return new Response(null, { status: 204 })
    }
    const owner = url.pathname.match(/^\/admin\/instances\/([^/]+)\/account$/u)
    if (owner && request.method === 'DELETE') {
      const instance = instances.get(decodeURIComponent(owner[1] ?? ''))
      if (!instance) return problem(404, 'not-found', 'No such instance.')
      instance.account = null
      return new Response(null, { status: 204 })
    }
    const grant = url.pathname.match(/^\/admin\/instances\/([^/]+)\/license$/u)
    if (grant) {
      const instance = instances.get(decodeURIComponent(grant[1] ?? ''))
      if (!instance) return problem(404, 'not-found', 'No such instance.')
      if (request.method === 'PUT') {
        const body = (await request.json()) as Partial<Omit<FakeLicense, 'id'>>
        instance.license = {
          id: instance.license?.id ?? `lic_${crypto.randomUUID()}`,
          edition: body.edition ?? 'pro',
          entitlements: body.entitlements ?? ['pro'],
          ...(body.limits ? { limits: body.limits } : {}),
        }
        return json(instance)
      }
      if (request.method === 'DELETE') {
        instance.license = null
        return new Response(null, { status: 204 })
      }
    }

    if (route === 'POST /v1/instances') {
      const thumbprint = await verifyProof(request)
      if (thumbprint instanceof Response) return thumbprint
      const body = (await request.json()) as Partial<RecordedRegistration>
      if (!body.productLine || !body.instanceUrl || !body.version) {
        return problem(422, 'validation-error', 'productLine, instanceUrl and version are required.')
      }
      const existing = byThumbprint(thumbprint)
      if (existing) return json({ instanceId: existing.instanceId }, 200)
      const instanceId = `ins_${crypto.randomUUID()}`
      instances.set(instanceId, {
        instanceId,
        keyThumbprint: thumbprint,
        productLine: body.productLine,
        instanceUrl: body.instanceUrl,
        version: body.version,
        account: null,
        license: null,
      })
      return json({ instanceId }, 201)
    }

    if (route === 'POST /v1/instances/claims') {
      const thumbprint = await verifyProof(request)
      if (thumbprint instanceof Response) return thumbprint
      const instance = byThumbprint(thumbprint)
      if (!instance) return problem(401, 'unregistered-instance', 'The instance key is not registered.')
      if (instance.account) return problem(409, 'instance-claimed', 'The instance already belongs to an account.')
      const tail = base64url.encode(crypto.getRandomValues(new Uint8Array(6))).toUpperCase().replace(/[^A-Z]/gu, 'X')
      const userCode = `${tail.slice(0, 4)}-${tail.slice(4, 8)}`
      claims.set(userCode, { instanceId: instance.instanceId, expiresAt: clock() + CLAIM_TTL_SECONDS * 1000 })
      const verificationUri = `${origin}/claim`
      return json(
        {
          userCode,
          verificationUri,
          verificationUriComplete: `${verificationUri}?code=${encodeURIComponent(userCode)}`,
          expiresIn: CLAIM_TTL_SECONDS,
        },
        201,
      )
    }

    if (route === 'POST /v1/license/sync') {
      const thumbprint = await verifyProof(request)
      if (thumbprint instanceof Response) return thumbprint
      const instance = byThumbprint(thumbprint)
      if (!instance) return problem(401, 'unregistered-instance', 'The instance key is not registered.')
      const body = (await request.json()) as Record<string, unknown>
      if ('usage' in body) return problem(422, 'validation-error', 'The sync carries no usage.')
      if (typeof body.instanceUrl === 'string') instance.instanceUrl = body.instanceUrl
      if (typeof body.version === 'string') instance.version = body.version
      return json(await synced(instance))
    }

    if (route === 'POST /v1/hosted-download/attachments') {
      const thumbprint = await verifyProof(request)
      if (thumbprint instanceof Response) return thumbprint
      const instance = byThumbprint(thumbprint)
      if (!instance) return problem(401, 'unregistered-instance', 'The instance key is not registered.')
      if (!instance.account) return problem(403, 'account-required', 'The instance does not belong to an account.')
      if (servicesOf(instance).length === 0 || exhausted.has(instance.account.id)) {
        return problem(403, 'quota-exhausted', "The account's hosted download allowance is used up.")
      }
      const body = (await request.json()) as Partial<RecordedAttachment>
      if (body.instanceUrl !== instance.instanceUrl) {
        return problem(403, 'instance-url-mismatch', 'instanceUrl is not the registered instance URL.')
      }
      if (!body.joinUrl || !body.downloaderId) return problem(422, 'validation-error', 'joinUrl and downloaderId are required.')
      const previous = attachmentRequests.find((item) => item.instanceId === instance.instanceId)
      const attachmentId = previous?.attachmentId ?? `att_${base64url.encode(crypto.getRandomValues(new Uint8Array(12)))}`
      attachmentRequests.push({
        attachmentId,
        instanceId: instance.instanceId,
        keyThumbprint: thumbprint,
        instanceUrl: body.instanceUrl,
        joinUrl: body.joinUrl,
        downloaderId: body.downloaderId,
        ...(body.joinCode ? { joinCode: body.joinCode } : {}),
      })
      return json({ attachmentId, status: 'pending', downloaderId: body.downloaderId }, previous ? 200 : 201)
    }

    return problem(404, 'not-found', `${route} is not served by the fake Charter.`)
  }

  return {
    origin,
    serviceEndpoint,
    handle,
    instances,
    attachmentRequests,
    connect,
    approveClaim,
    /** The user codes of the claims still waiting for approval. */
    pendingClaims: () => [...claims.keys()],
    /** Takes the instance away from its account, as releasing it on Charter does. */
    release(instanceId: string) {
      instanceOf(instanceId).account = null
    },
    /** Replaces the account's hosted-download allowance; null takes the service away. */
    setHostedLimits(accountId: string, limits: Record<string, number> | null) {
      hostedLimits.set(accountId, limits)
    },
    /** Marks the account's allowance as used up for the month, or no longer. */
    exhaust(accountId: string, used = true) {
      if (used) exhausted.add(accountId)
      else exhausted.delete(accountId)
    },
    /** Grants (or replaces) the instance's license, as buying Pro on Charter does. */
    grant(instanceId: string, entitlements: string[] = ['pro'], extras: Partial<Omit<FakeLicense, 'id' | 'entitlements'>> = {}) {
      const instance = instanceOf(instanceId)
      instance.license = {
        id: instance.license?.id ?? `lic_${crypto.randomUUID()}`,
        edition: 'pro',
        ...extras,
        entitlements,
      }
    },
    /** Takes the instance's license away. */
    revoke(instanceId: string) {
      instanceOf(instanceId).license = null
    },
  }
}

export type FakeCharter = ReturnType<typeof createFakeCharter>

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function problem(status: number, type: string, detail: string) {
  return new Response(JSON.stringify({ type: `https://charter.test/problems/${type}`, title: type, status, detail }), {
    status,
    headers: { 'Content-Type': 'application/problem+json' },
  })
}
