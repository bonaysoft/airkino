// Signed, short-lived tickets the Stremio addon puts in the stream URLs it hands
// out, and the derivation of a user's addon token from its stored id.

/** Plays an archived file: a redirect to a fresh link from its storage. */
export interface PlayTicket {
  kind: 'play'
  userId: string
  storageId: string
  objectKey: string
  exp: number
}

/** Streams a torrent release while it downloads, then archives and indexes it as this title. */
export interface LiveTicket {
  kind: 'live'
  userId: string
  magnet: string
  infoHash: string
  /** The media key the finished download is indexed under, such as `tmdb:movie:550`. */
  mediaKey: string
  title: string
  season: number | null
  episode: number | null
  /** An already-running download to reuse instead of starting a new one. */
  downloadId?: string
  exp: number
}

export type StremioTicket = PlayTicket | LiveTicket

export class InvalidStremioTicketError extends Error {
  constructor() {
    super('The stream link is invalid or has expired.')
    this.name = 'InvalidStremioTicketError'
  }
}

export const STREMIO_TICKET_TTL_MS = 6 * 60 * 60 * 1000

export async function issueStremioTicket(
  secret: string,
  ticket: Omit<PlayTicket, 'exp'> | Omit<LiveTicket, 'exp'>,
  nowMs = Date.now(),
): Promise<string> {
  const payload = toBase64Url(
    new TextEncoder().encode(JSON.stringify({ ...ticket, exp: nowMs + STREMIO_TICKET_TTL_MS })),
  )
  return `${payload}.${await hmac(secret, `ticket:${payload}`)}`
}

export async function verifyStremioTicket(secret: string, value: string, nowMs = Date.now()): Promise<StremioTicket> {
  const [payload, signature, ...rest] = value.split('.')
  if (!payload || !signature || rest.length > 0) throw new InvalidStremioTicketError()
  if (!timingSafeEqual(signature, await hmac(secret, `ticket:${payload}`))) throw new InvalidStremioTicketError()
  let parsed: unknown
  try {
    parsed = JSON.parse(new TextDecoder().decode(fromBase64Url(payload)))
  } catch {
    throw new InvalidStremioTicketError()
  }
  const ticket = parsed as StremioTicket
  if (!ticket || typeof ticket !== 'object' || typeof ticket.exp !== 'number' || ticket.exp <= nowMs) {
    throw new InvalidStremioTicketError()
  }
  if (typeof ticket.userId !== 'string') throw new InvalidStremioTicketError()
  if (ticket.kind === 'play' && typeof ticket.storageId === 'string' && typeof ticket.objectKey === 'string') {
    return ticket
  }
  if (
    ticket.kind === 'live' &&
    typeof ticket.magnet === 'string' &&
    typeof ticket.infoHash === 'string' &&
    typeof ticket.mediaKey === 'string' &&
    typeof ticket.title === 'string' &&
    (ticket.downloadId === undefined || typeof ticket.downloadId === 'string')
  ) {
    return ticket
  }
  throw new InvalidStremioTicketError()
}

/** The addon token of a stored token id; the token itself is never stored. */
export function deriveStremioToken(secret: string, tokenId: string): Promise<string> {
  return hmac(secret, `token:${tokenId}`)
}

async function hmac(secret: string, message: string): Promise<string> {
  if (!secret || secret.length < 16) throw new Error('Stremio signing secret is not configured.')
  const keyBytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`airkino:stremio:v1:${secret}`))
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))
  return toBase64Url(new Uint8Array(signature))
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
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0))
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}
