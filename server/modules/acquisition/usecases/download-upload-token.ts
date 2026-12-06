export interface DownloadUploadTokenClaims {
  downloadId: string
  storageId: string
  downloaderId: string
  userId: string
  exp: number
}

export class InvalidDownloadUploadTokenError extends Error {
  constructor(message = 'Download upload token is invalid or expired.') {
    super(message)
    this.name = 'InvalidDownloadUploadTokenError'
  }
}

export class UploadTokenScopeMismatchError extends Error {
  constructor(message = 'Upload token is not authorized for this download or storage.') {
    super(message)
    this.name = 'UploadTokenScopeMismatchError'
  }
}

const TOKEN_PREFIX = 'airkino_upl_'
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000

export async function issueDownloadUploadToken(
  secret: string,
  claims: Omit<DownloadUploadTokenClaims, 'exp'>,
  nowMs = Date.now(),
  ttlMs = DEFAULT_TTL_MS,
): Promise<string> {
  const payload: DownloadUploadTokenClaims & { purpose: 'download-upload' } = {
    ...claims,
    exp: nowMs + ttlMs,
    purpose: 'download-upload',
  }
  const encodedPayload = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)))
  const signature = await sign(secret, encodedPayload)
  return `${TOKEN_PREFIX}${encodedPayload}.${signature}`
}

export async function verifyDownloadUploadToken(
  secret: string,
  token: string,
  nowMs = Date.now(),
): Promise<DownloadUploadTokenClaims> {
  if (!token.startsWith(TOKEN_PREFIX)) {
    throw new InvalidDownloadUploadTokenError()
  }
  const rest = token.slice(TOKEN_PREFIX.length)
  const dot = rest.indexOf('.')
  if (dot <= 0 || rest.indexOf('.', dot + 1) !== -1) {
    throw new InvalidDownloadUploadTokenError()
  }
  const encodedPayload = rest.slice(0, dot)
  const providedSig = rest.slice(dot + 1)
  const expectedSig = await sign(secret, encodedPayload)
  if (!timingSafeEqual(providedSig, expectedSig)) {
    throw new InvalidDownloadUploadTokenError()
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(new TextDecoder().decode(fromBase64Url(encodedPayload)))
  } catch {
    throw new InvalidDownloadUploadTokenError()
  }
  if (!parsed || typeof parsed !== 'object') throw new InvalidDownloadUploadTokenError()
  const record = parsed as Record<string, unknown>
  if (
    record.purpose !== 'download-upload' ||
    typeof record.downloadId !== 'string' ||
    typeof record.storageId !== 'string' ||
    typeof record.downloaderId !== 'string' ||
    typeof record.userId !== 'string' ||
    typeof record.exp !== 'number' ||
    !Number.isFinite(record.exp)
  ) {
    throw new InvalidDownloadUploadTokenError()
  }
  if (record.exp <= nowMs) {
    throw new InvalidDownloadUploadTokenError('Download upload token has expired.')
  }
  return {
    downloadId: record.downloadId,
    storageId: record.storageId,
    downloaderId: record.downloaderId,
    userId: record.userId,
    exp: record.exp,
  }
}

async function sign(secret: string, payload: string): Promise<string> {
  if (!secret || secret.length < 16) {
    throw new Error('Upload token signing secret is not configured.')
  }
  const keyBytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`airkino:download-upload-token:v1:${secret}`),
  )
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload))
  return toBase64Url(new Uint8Array(sig))
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('=', '').replaceAll('+', '-').replaceAll('/', '_')
}

function fromBase64Url(value: string): Uint8Array {
  const padded = value
    .replaceAll('-', '+')
    .replaceAll('_', '/')
    .padEnd(Math.ceil(value.length / 4) * 4, '=')
  const binary = atob(padded)
  return Uint8Array.from(binary, (char) => char.charCodeAt(0))
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return diff === 0
}
