// The address a node fetches a requested song from (ADR 0024): signed, and good until it expires
// and only while its download is live, so no key is stored for it.
import type { MusicDownloadQuality } from '@shared/types/acquisition'

const QUALITIES: readonly MusicDownloadQuality[] = ['standard', 'exhigh', 'lossless', 'hires']

/** What a signed address grants: one song, at one quality, for one download, until it expires. */
export interface MusicDownloadGrant {
  downloadId: string
  trackId: string
  quality: MusicDownloadQuality
  expiresAt: number
}

/** The `key` query value of a song's content address. */
export async function signMusicDownloadKey(secret: string, grant: MusicDownloadGrant): Promise<string> {
  const payload = `${grant.downloadId}.${grant.quality}.${grant.expiresAt}`
  return `${payload}.${await sign(secret, grant.trackId, payload)}`
}

/** The grant a key carries for this song, or null when it is not one Airkino signed for it. */
export async function readMusicDownloadKey(
  secret: string,
  trackId: string,
  key: string,
): Promise<MusicDownloadGrant | null> {
  const parts = key.split('.')
  if (parts.length !== 4) return null
  const [downloadId, quality, expires, signature] = parts
  const expiresAt = Number(expires)
  if (!QUALITIES.includes(quality as MusicDownloadQuality) || !Number.isSafeInteger(expiresAt)) return null
  const expected = await sign(secret, trackId, `${downloadId}.${quality}.${expires}`)
  if (!timingSafeEqual(expected, signature)) return null
  return { downloadId, trackId, quality: quality as MusicDownloadQuality, expiresAt }
}

async function sign(secret: string, trackId: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(`music-download:${secret}`),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${trackId}.${payload}`)))
  let binary = ''
  for (const byte of mac) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let index = 0; index < a.length; index += 1) diff |= a.charCodeAt(index) ^ b.charCodeAt(index)
  return diff === 0
}
