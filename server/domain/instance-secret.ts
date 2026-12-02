/** The shortest instance secret accepted, whether set as AIRKINO_SECRET or generated. */
export const MIN_INSTANCE_SECRET_LENGTH = 32

/** What each secret derived from the instance secret is used for; the label keeps them independent. */
export type DerivedSecretPurpose = 'better-auth' | 'connector-credentials' | 'download-resource-ref'

/** A new random instance secret: 32 random bytes, hex-encoded. */
export function generateInstanceSecret(): string {
  return toHex(crypto.getRandomValues(new Uint8Array(32)))
}

export function validateInstanceSecret(secret: string): void {
  if (secret.length < MIN_INSTANCE_SECRET_LENGTH) {
    throw new Error(`AIRKINO_SECRET must be at least ${MIN_INSTANCE_SECRET_LENGTH} characters.`)
  }
}

/** HMAC-SHA256(instance secret, purpose), hex-encoded: one independent 64-character secret per purpose. */
export async function deriveSecret(instanceSecret: string, purpose: DerivedSecretPurpose): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(instanceSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(`airkino:${purpose}`))
  return toHex(new Uint8Array(signature))
}

function toHex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}
