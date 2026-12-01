import { describe, expect, it } from 'vitest'
import {
  deriveStremioToken,
  InvalidStremioTicketError,
  issueStremioTicket,
  STREMIO_TICKET_TTL_MS,
  verifyStremioTicket,
} from './stremio-ticket'

const secret = '0123456789abcdef0123456789abcdef'
const live = {
  kind: 'live' as const,
  userId: 'user-1',
  magnet: 'magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df6748d566095a10',
  infoHash: '08ada5a7a6183aae1e09d831df6748d566095a10',
  mediaKey: 'tmdb:movie:45745',
  title: 'Sintel 2010',
  season: null,
  episode: null,
}

describe('Stremio tickets', () => {
  it('verifies what it signed until it expires', async () => {
    const now = 1_000_000
    const ticket = await issueStremioTicket(secret, live, now)
    expect(await verifyStremioTicket(secret, ticket, now + 1)).toEqual({ ...live, exp: now + STREMIO_TICKET_TTL_MS })
    await expect(verifyStremioTicket(secret, ticket, now + STREMIO_TICKET_TTL_MS)).rejects.toBeInstanceOf(
      InvalidStremioTicketError,
    )
    const play = await issueStremioTicket(secret, {
      kind: 'play',
      userId: 'user-1',
      storageId: 'storage-1',
      objectKey: 'a.mkv',
    })
    expect(await verifyStremioTicket(secret, play)).toMatchObject({ kind: 'play', objectKey: 'a.mkv' })
  })

  it('refuses a ticket that was changed, signed with another secret, or malformed', async () => {
    const ticket = await issueStremioTicket(secret, live)
    const [payload, signature] = ticket.split('.')
    const forged = `${btoa(JSON.stringify({ ...live, mediaKey: 'tmdb:movie:1', exp: Date.now() + 1000 })).replaceAll('=', '')}.${signature}`
    for (const value of [forged, `${payload}`, `${ticket}.x`, 'a.b']) {
      await expect(verifyStremioTicket(secret, value)).rejects.toBeInstanceOf(InvalidStremioTicketError)
    }
    await expect(verifyStremioTicket('another-secret-of-enough-length', ticket)).rejects.toBeInstanceOf(
      InvalidStremioTicketError,
    )
    const wrongShape = await issueStremioTicket(secret, { ...live, kind: 'other' } as unknown as typeof live)
    await expect(verifyStremioTicket(secret, wrongShape)).rejects.toBeInstanceOf(InvalidStremioTicketError)
  })

  it('derives the same token from the same id, and another from another', async () => {
    const token = await deriveStremioToken(secret, 'id-1')
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(await deriveStremioToken(secret, 'id-1')).toBe(token)
    expect(await deriveStremioToken(secret, 'id-2')).not.toBe(token)
    await expect(deriveStremioToken('short', 'id-1')).rejects.toThrow(/secret/)
  })
})
