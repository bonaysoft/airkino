import { ResourceNotFoundError } from '@server/kernel/errors'
import { verifyStremioTicket } from '@server/security/stremio-ticket'
import { describe, expect, it } from 'vitest'
import type { MediaFileRecord } from '../ports'
import type { LibraryDeps as Deps } from './deps'
import { issuePlayAddress } from './play-addresses'

const SECRET = '0123456789abcdef0123456789abcdef'
const file = {
  id: 'file-1',
  storageId: 'storage-1',
  objectKey: 'library/Dune/Dune Part Two.mkv',
  fileName: 'Dune Part Two.mkv',
} as MediaFileRecord

function deps(files: MediaFileRecord[]): Deps {
  return { mediaFilesRepo: { get: async (id: string) => files.find((f) => f.id === id) ?? null } } as unknown as Deps
}

describe('play addresses', () => {
  it('signs a short-lived address of the file, named after it [spec: title/play-address]', async () => {
    const nowMs = Date.parse('2026-12-02T00:00:00Z')
    const address = await issuePlayAddress(deps([file]), SECRET, {
      userId: 'member',
      fileId: 'file-1',
      playBase: 'https://airkino.test/api/play',
      nowMs,
    })
    expect(address.expiresAt).toBe('2026-12-02T06:00:00.000Z')
    const [, , , , , ticket, name] = address.url.split('/')
    expect(name).toBe('Dune%20Part%20Two.mkv')
    expect(await verifyStremioTicket(SECRET, ticket ?? '', nowMs)).toMatchObject({
      kind: 'play',
      userId: 'member',
      storageId: 'storage-1',
      objectKey: 'library/Dune/Dune Part Two.mkv',
    })
    await expect(verifyStremioTicket(SECRET, ticket ?? '', nowMs + 6 * 60 * 60 * 1000 + 1)).rejects.toThrow()
  })

  it('refuses a file the index does not hold', async () => {
    await expect(
      issuePlayAddress(deps([]), SECRET, { userId: 'member', fileId: 'missing', playBase: 'https://x/api/play' }),
    ).rejects.toBeInstanceOf(ResourceNotFoundError)
  })
})
