import { decryptConnectorPayload } from '@server/modules/platform'

export function randomToken(): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(32)))
}

export async function s256CodeChallenge(verifier: string): Promise<string> {
  return base64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
}

export async function unsealTransaction<T extends { purpose: string }>(
  secret: string,
  sealed: string,
  purpose: T['purpose'],
): Promise<T | null> {
  let value: unknown
  try {
    value = await decryptConnectorPayload(secret, sealed)
  } catch {
    return null
  }
  return isSealedFor<T>(value, purpose) ? value : null
}

function isSealedFor<T extends { purpose: string }>(value: unknown, purpose: string): value is T {
  return typeof value === 'object' && value !== null && 'purpose' in value && value.purpose === purpose
}

export function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/gu, '-')
    .replace(/\//gu, '_')
    .replace(/=+$/u, '')
}
