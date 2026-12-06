import type { CloudRegistration } from '@shared/settings'
import { decodeJwt } from 'jose'

export const AIRMETA_ORIGIN = 'https://airmeta.tftt.cc'

export type MetadataTransport = { origin: string; fetch: typeof fetch }
export type MetadataDestination = string | MetadataTransport

export function fetchMetadata(destination: MetadataDestination | undefined, input: URL | string, init?: RequestInit) {
  const send = typeof destination === 'object' ? destination.fetch : fetch
  return send(input, init)
}

export function createAirMetaTransport(
  origin: string,
  /** The instance's registration, with its key when the key can be read. */
  registration: () => Promise<(Pick<CloudRegistration, 'instanceId' | 'license'> & { privateJwk?: JsonWebKey }) | null>,
  {
    signProof,
    send = (input, init) => fetch(input, init),
    now = Date.now,
  }: {
    /** Signs the proof that a request comes from the instance holding the key (the cloud's DPoP). */
    signProof: (privateJwk: JsonWebKey, method: string, url: URL) => Promise<string>
    send?: typeof fetch
    now?: () => number
  },
): MetadataTransport {
  let identity: ReturnType<typeof registration> | undefined

  return {
    origin,
    async fetch(input, init) {
      const url = new URL(input instanceof Request ? input.url : input)
      if (url.origin !== origin || !url.pathname.startsWith('/v1/')) return send(input, init)
      identity ??= registration()
      const instance = await identity
      if (!instance?.instanceId) return send(input, init)

      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
      headers.set('X-Airkino-Instance-Id', instance.instanceId)
      const method = init?.method ?? (input instanceof Request ? input.method : 'GET')
      const key = origin === AIRMETA_ORIGIN ? instance.privateJwk : undefined
      const withProof = async (target: URL) => {
        const requestHeaders = new Headers(headers)
        const proof = key && (await signProof(key, method, target).catch(() => null))
        if (proof) requestHeaders.set('DPoP', proof)
        else {
          const token = instance.license?.status === 'active' ? instance.license.certificate : undefined
          if (origin === AIRMETA_ORIGIN && token && isCurrent(token, now())) {
            requestHeaders.set('Authorization', `Bearer ${token}`)
          }
        }
        return requestHeaders
      }

      // Workers forward request headers across automatic redirects. First read the
      // redirect ourselves so instance credentials only go to AirMeta.
      const redirect = init?.redirect ?? (input instanceof Request ? input.redirect : 'follow')
      if (redirect !== 'follow') return send(input, { ...init, headers: await withProof(url) })
      let target = url
      let response = await send(input, { ...init, headers: await withProof(target), redirect: 'manual' })
      if (!['GET', 'HEAD'].includes(method.toUpperCase())) return response

      for (let hop = 0; hop < 20; hop++) {
        const location = response.headers.get('Location')
        if (!location || ![301, 302, 303, 307, 308].includes(response.status)) return response
        await response.body?.cancel()
        target = new URL(location, target)
        if (target.origin !== origin || !target.pathname.startsWith('/v1/')) {
          const publicHeaders = new Headers(headers)
          publicHeaders.delete('X-Airkino-Instance-Id')
          publicHeaders.delete('Authorization')
          publicHeaders.delete('DPoP')
          return send(target, { ...init, method, headers: publicHeaders, redirect: 'follow' })
        }
        response = await send(target, { ...init, method, headers: await withProof(target), redirect: 'manual' })
      }
      await response.body?.cancel()
      throw new TypeError('Too many AirMeta redirects.')
    },
  }
}

function isCurrent(token: string, now: number): boolean {
  try {
    const { exp } = decodeJwt(token)
    return typeof exp === 'number' && exp * 1000 > now
  } catch {
    return false
  }
}
