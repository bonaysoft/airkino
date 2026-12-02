// A test double of Charter (ADR 0008 Contract 4 and 5, ADR 0010): instance registration,
// license sync, licence-code activation and hosted-download attachments, each authenticated by a DPoP
// proof (RFC 9449) of the instance key alone. Anonymous instances have no
// license until the double grants one. It uses only Web APIs and jose, so the
// api tests serve it as their outbound fetch and `serve.ts` runs it locally.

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

/** A license as the double holds it; the optional fields are ADR 0010's additions. */
export interface FakeLicense {
  id: string
  edition: string
  entitlements: string[]
  limits?: Record<string, number>
  balances?: Record<string, number>
  holder?: string
  grantedAt?: string
  /** When the included hosted download ends. */
  hostedValidUntil?: string
}

/** The usage an instance reported with a sync or an activation (ADR 0010). */
export interface RecordedUsageReport {
  instanceId: string
  usage: unknown
}

interface Instance extends RecordedRegistration {
  license: FakeLicense | null
}

interface LicenseCode {
  license: Omit<FakeLicense, 'id'>
  /** The instance the code is bound to, once activated. */
  instanceId: string | null
  licenseId: string
}

const PROOF_SKEW_SECONDS = 60
const HOSTED_DOWNLOAD = 'hosted_download'

export function createFakeCharter({ origin, clock = Date.now }: FakeCharterOptions) {
  const instances = new Map<string, Instance>()
  const seenProofs = new Set<string>()
  const attachmentRequests: RecordedAttachment[] = []
  const usageReports: RecordedUsageReport[] = []
  const licenseCodes = new Map<string, LicenseCode>()
  const signingKey = generateKeyPair('EdDSA', { crv: 'Ed25519' })
  const serviceEndpoint = `${origin}/v1/hosted-download`

  function byThumbprint(thumbprint: string) {
    for (const instance of instances.values()) if (instance.keyThumbprint === thumbprint) return instance
    return undefined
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
    const license = instance.license
    const hosted = license.entitlements.includes(HOSTED_DOWNLOAD)
    return {
      id: license.id,
      edition: license.edition,
      status: 'active',
      entitlements: license.entitlements,
      limits:
        license.limits ??
        (hosted ? { 'hosted_download.bytes_per_month': 107374182400, 'hosted_download.concurrent_tasks': 2 } : {}),
      services: hosted
        ? [
            {
              key: HOSTED_DOWNLOAD,
              endpoint: serviceEndpoint,
              ...(license.hostedValidUntil ? { validUntil: license.hostedValidUntil } : {}),
            },
          ]
        : [],
      ...(license.balances ? { balances: license.balances } : {}),
      ...(license.holder ? { holder: license.holder } : {}),
      ...(license.grantedAt ? { grantedAt: license.grantedAt } : {}),
      refreshAfter: new Date(clock() + 6 * 3600_000).toISOString(),
      certificate,
    }
  }

  /** Mints a licence code for a license an instance binds when it activates the code. */
  function issueLicenseCode(license: Omit<FakeLicense, 'id'>): string {
    const tail = base64url.encode(crypto.getRandomValues(new Uint8Array(6))).toUpperCase().replace(/[^A-Z0-9]/gu, 'X')
    const code = `AK-PRO-${tail.slice(0, 4)}-${tail.slice(4, 8)}`
    licenseCodes.set(code, { license, instanceId: null, licenseId: `lic_${crypto.randomUUID()}` })
    return code
  }

  async function recordUsage(instance: Instance, request: Request) {
    const body = (await request.json()) as Record<string, unknown>
    if (body.usage !== undefined) usageReports.push({ instanceId: instance.instanceId, usage: body.usage })
    if (typeof body.instanceUrl === 'string') instance.instanceUrl = body.instanceUrl
    if (typeof body.version === 'string') instance.version = body.version
    return body
  }

  async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const route = `${request.method} ${url.pathname}`

    if (route === 'GET /admin/instances') return json([...instances.values()])
    if (route === 'GET /admin/attachments') return json(attachmentRequests)
    if (route === 'GET /admin/usage') return json(usageReports)
    if (route === 'POST /admin/license-codes') {
      const body = (await request.json()) as Partial<Omit<FakeLicense, 'id'>>
      const code = issueLicenseCode({
        edition: body.edition ?? 'pro',
        entitlements: body.entitlements ?? ['pro', HOSTED_DOWNLOAD],
        ...(body.limits ? { limits: body.limits } : {}),
        ...(body.balances ? { balances: body.balances } : {}),
        ...(body.holder ? { holder: body.holder } : {}),
        grantedAt: body.grantedAt ?? new Date(clock()).toISOString(),
        ...(body.hostedValidUntil ? { hostedValidUntil: body.hostedValidUntil } : {}),
      })
      return json({ code }, 201)
    }
    const grant = url.pathname.match(/^\/admin\/instances\/([^/]+)\/license$/u)
    if (grant) {
      const instance = instances.get(decodeURIComponent(grant[1] ?? ''))
      if (!instance) return problem(404, 'not-found', 'No such instance.')
      if (request.method === 'PUT') {
        const body = (await request.json()) as Partial<Omit<FakeLicense, 'id'>>
        instance.license = {
          ...body,
          id: instance.license?.id ?? `lic_${crypto.randomUUID()}`,
          edition: body.edition ?? 'plus',
          entitlements: body.entitlements ?? [HOSTED_DOWNLOAD],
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
        license: null,
      })
      return json({ instanceId }, 201)
    }

    if (route === 'POST /v1/license/sync') {
      const thumbprint = await verifyProof(request)
      if (thumbprint instanceof Response) return thumbprint
      const instance = byThumbprint(thumbprint)
      if (!instance) return problem(401, 'unknown-instance', 'The instance key is not registered.')
      await recordUsage(instance, request)
      return json({ instanceId: instance.instanceId, license: await licenseOf(instance) })
    }

    if (route === 'POST /v1/license/activations') {
      const thumbprint = await verifyProof(request)
      if (thumbprint instanceof Response) return thumbprint
      const instance = byThumbprint(thumbprint)
      if (!instance) return problem(401, 'unknown-instance', 'The instance key is not registered.')
      const body = await recordUsage(instance, request)
      const code = typeof body.licenseCode === 'string' ? licenseCodes.get(body.licenseCode.trim()) : undefined
      if (!code) return problem(404, 'invalid-license-code', 'No license has this code.')
      if (code.instanceId && code.instanceId !== instance.instanceId) {
        return problem(409, 'license-code-used', 'The code is bound to another instance.')
      }
      code.instanceId = instance.instanceId
      instance.license = { id: code.licenseId, ...code.license }
      return json({ instanceId: instance.instanceId, license: await licenseOf(instance) })
    }

    if (route === 'POST /v1/hosted-download/attachments') {
      const thumbprint = await verifyProof(request)
      if (thumbprint instanceof Response) return thumbprint
      const instance = byThumbprint(thumbprint)
      if (!instance) return problem(401, 'unknown-instance', 'The instance key is not registered.')
      if (!instance.license?.entitlements.includes(HOSTED_DOWNLOAD)) {
        return problem(403, 'entitlement-required', 'The license does not grant hosted_download.')
      }
      const body = (await request.json()) as Partial<RecordedAttachment>
      if (body.instanceUrl !== instance.instanceUrl) {
        return problem(403, 'instance-mismatch', 'instanceUrl is not the registered instance URL.')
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
    usageReports,
    issueLicenseCode,
    /** Grants (or replaces) the instance's license with these entitlements and ADR 0010 extras. */
    grant(
      instanceId: string,
      entitlements: string[] = [HOSTED_DOWNLOAD],
      extras: Partial<Omit<FakeLicense, 'id' | 'entitlements'>> = {},
    ) {
      const instance = instances.get(instanceId)
      if (!instance) throw new Error(`No instance ${instanceId}`)
      instance.license = {
        id: instance.license?.id ?? `lic_${crypto.randomUUID()}`,
        edition: 'plus',
        ...extras,
        entitlements,
      }
    },
    /** Takes the instance's license away, leaving it anonymous. */
    revoke(instanceId: string) {
      const instance = instances.get(instanceId)
      if (!instance) throw new Error(`No instance ${instanceId}`)
      instance.license = null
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
