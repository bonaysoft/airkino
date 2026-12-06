// Play addresses: short-lived links to a version that an external player (IINA, VLC,
// Infuse) opens without the web session. They carry a signed play ticket, the same
// kind the Stremio addon hands out, so anyone holding one can play that file until it
// expires.

import { ResourceNotFoundError } from '@server/kernel/errors'
import { issueStremioTicket, type PlayTicket, STREMIO_TICKET_TTL_MS } from '@server/security/stremio-ticket'
import type { PlayAddress } from '@shared/types'
import type { LibraryDeps } from './deps'

export async function issuePlayAddress(
  deps: LibraryDeps,
  ticketSecret: string,
  input: { userId: string; fileId: string; playBase: string; nowMs?: number },
): Promise<PlayAddress> {
  const file = await deps.mediaFilesRepo.get(input.fileId)
  if (!file) throw new ResourceNotFoundError('File not found.')
  const nowMs = input.nowMs ?? Date.now()
  const ticket: Omit<PlayTicket, 'exp'> = {
    kind: 'play',
    userId: input.userId,
    storageId: file.storageId,
    objectKey: file.objectKey,
  }
  // The file name ends the path so players that read the extension know the format.
  const token = await issueStremioTicket(ticketSecret, ticket, nowMs)
  return {
    url: `${input.playBase}/${token}/${encodeURIComponent(file.fileName)}`,
    expiresAt: new Date(nowMs + STREMIO_TICKET_TTL_MS).toISOString(),
  }
}
