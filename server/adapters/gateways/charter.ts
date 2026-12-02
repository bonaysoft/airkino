import {
  type Charter,
  CharterLicenseCodeError,
  CharterUnauthorizedError,
  CharterUnavailableError,
  type InstanceKey,
} from '@server/usecases/ports'
import { HOSTED_ATTACHMENT_STATUSES } from '@shared/types'
import { calculateJwkThumbprint, exportJWK, generateKeyPair, importJWK, SignJWT } from 'jose'
import { z } from 'zod'

const PRODUCT_LINE = 'airkino'

const licenseSchema = z.object({
  id: z.string().min(1),
  edition: z.string().min(1),
  status: z.string().min(1),
  entitlements: z.array(z.string()),
  limits: z.record(z.string(), z.number()).default({}),
  services: z
    .array(z.object({ key: z.string().min(1), endpoint: z.string().url(), validUntil: z.string().optional() }))
    .default([]),
  balances: z.record(z.string(), z.number()).optional(),
  holder: z.string().optional(),
  grantedAt: z.string().optional(),
  refreshAfter: z.string().optional(),
  certificate: z.string().optional(),
})

const registrationSchema = z.object({ instanceId: z.string().min(1) })

const syncSchema = z.object({ instanceId: z.string().min(1), license: licenseSchema.nullable() })

const attachmentSchema = z.object({
  attachmentId: z.string().min(1),
  status: z.enum(HOSTED_ATTACHMENT_STATUSES),
  error: z.string().optional(),
})

/**
 * Charter as ADR 0008 Contract 5 defines it. Every call carries a DPoP proof
 * (RFC 9449) by the instance key and no Authorization header: Charter finds
 * the instance, and its license, by the proof key.
 */
export function createCharter(origin: string, fetchImpl: typeof fetch = (input, init) => fetch(input, init)): Charter {
  async function post(key: InstanceKey, url: string, body: unknown): Promise<unknown> {
    const headers = new Headers({
      'Content-Type': 'application/json',
      Accept: 'application/json',
      DPoP: await dpopProof(key, 'POST', url),
    })
    let response: Response
    try {
      response = await fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body) })
    } catch (cause) {
      throw new CharterUnavailableError(`Charter could not be reached at ${url}.`, { cause })
    }
    const json = await response.json().catch(() => null)
    if (response.status === 401) {
      throw new CharterUnauthorizedError(problemDetail(json) ?? 'Charter does not know the instance key.')
    }
    const code = problemCode(json)
    if (code === 'invalid-license-code' || code === 'license-code-used') {
      throw new CharterLicenseCodeError(
        code === 'invalid-license-code' ? 'invalid' : 'used',
        problemDetail(json) ?? 'Charter refused the licence code.',
      )
    }
    if (!response.ok) {
      throw new CharterUnavailableError(
        `Charter answered ${response.status} at ${url}: ${problemDetail(json) ?? response.statusText}`,
      )
    }
    return json
  }

  return {
    async generateKey() {
      const { privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true })
      const privateJwk = await exportJWK(privateKey)
      return { privateJwk, thumbprint: await calculateJwkThumbprint(publicJwk(privateJwk)) }
    },

    async register(key, { instanceUrl, version }) {
      const json = await post(key, `${origin}/v1/instances`, { productLine: PRODUCT_LINE, instanceUrl, version })
      return parse(registrationSchema, json, 'registration')
    },

    async sync(key, input) {
      return parse(syncSchema, await post(key, `${origin}/v1/license/sync`, input), 'license sync')
    },

    async activate(key, input) {
      return parse(syncSchema, await post(key, `${origin}/v1/license/activations`, input), 'license activation')
    },

    async attach(key, serviceEndpoint, input) {
      const json = await post(key, `${serviceEndpoint.replace(/\/+$/u, '')}/attachments`, input)
      return parse(attachmentSchema, json, 'attachment')
    },
  }
}

async function dpopProof(key: InstanceKey, method: string, url: string): Promise<string> {
  return new SignJWT({ htm: method, htu: url, jti: crypto.randomUUID() })
    .setProtectedHeader({ typ: 'dpop+jwt', alg: 'EdDSA', jwk: publicJwk(key.privateJwk) })
    .setIssuedAt()
    .sign(await importJWK(key.privateJwk, 'EdDSA'))
}

function publicJwk(privateJwk: JsonWebKey) {
  return { kty: 'OKP', crv: 'Ed25519', x: privateJwk.x as string }
}

function parse<T>(schema: z.ZodType<T>, json: unknown, what: string): T {
  const parsed = schema.safeParse(json)
  if (!parsed.success) throw new CharterUnavailableError(`Charter's ${what} response is not as expected.`)
  return parsed.data
}

/** The last path segment of a problem's `type` URI, such as `invalid-license-code`. */
function problemCode(json: unknown): string | undefined {
  if (!json || typeof json !== 'object') return undefined
  const { type } = json as { type?: unknown }
  return typeof type === 'string' ? type.split('/').at(-1) : undefined
}

function problemDetail(json: unknown): string | undefined {
  if (!json || typeof json !== 'object') return undefined
  const { detail, title } = json as { detail?: unknown; title?: unknown }
  if (typeof detail === 'string' && detail) return detail
  return typeof title === 'string' && title ? title : undefined
}
