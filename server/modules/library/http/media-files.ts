import { zValidator } from '@hono/zod-validator'
import type { Env } from '@server/env'
import { pageRepresentation, problem, requireAdminMiddleware, setPageLinks } from '@server/kernel/http'
import {
  archivedFileError,
  credentialsSecret,
  openArchivedFile,
  respondWithArchivedFile,
} from '@server/modules/storage'
import { MEDIA_FILE_MEDIA_TYPES, type MediaFile } from '@shared/types/library'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import type { MediaFileRecord } from '../ports'
import { openIndexedFile, removeLibraryFile } from '../usecases/library-files'
import { issuePlayAddress } from '../usecases/play-addresses'
import { InvalidStremioTicketError, verifyStremioTicket } from '../usecases/stremio-ticket'
import type { LibraryEnv } from './env'
import { libraryFileId } from './schemas'

const fileParamsSchema = z.object({ fileId: libraryFileId })
const listQuerySchema = z
  .object({
    tmdbId: z.coerce.number().int().positive().optional(),
    mediaType: z.enum(MEDIA_FILE_MEDIA_TYPES).optional(),
    imdbId: z
      .string()
      .regex(/^tt\d{1,10}$/u)
      .optional(),
    seasonNumber: z.coerce.number().int().min(0).max(1000).optional(),
    episodeNumber: z.coerce.number().int().min(0).max(10000).optional(),
    page: z.coerce.number().int().positive().default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.tmdbId !== undefined && value.mediaType === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['mediaType'],
        message: 'mediaType is required with tmdbId, since films and series have separate TMDB ids.',
      })
    }
  })

export function registerMediaFileRoutes(routes: Hono<LibraryEnv>) {
  routes.get('/media-files', requireAdminMiddleware, zValidator('query', listQuerySchema), async (c) => {
    const query = c.req.valid('query')
    const result = await c.get('deps').mediaFilesRepo.list(query)
    setPageLinks(c, query, result.total)
    return c.json(pageRepresentation(result.items.map(representation), query.page, query.pageSize, result.total))
  })

  // Takes a file out of the library; the stored object stays where it is.
  routes.delete('/media-files/:fileId', requireAdminMiddleware, async (c) => {
    const params = fileParamsSchema.safeParse(c.req.param())
    if (!params.success) return problem(c, 404, 'not-found', 'File not found')
    await removeLibraryFile(c.get('deps'), params.data.fileId)
    return c.body(null, 204)
  })

  // Every signed-in member plays what the drive holds; only listing the index is for administrators.
  routes.get('/media-files/:fileId/stream', async (c) => {
    const params = fileParamsSchema.safeParse(c.req.param())
    if (!params.success) return problem(c, 404, 'not-found', 'File not found')
    try {
      const stream = await openIndexedFile(c.get('deps'), credentialsSecret(c), {
        fileId: params.data.fileId,
        range: c.req.header('Range'),
        method: c.req.method === 'HEAD' ? 'HEAD' : 'GET',
      })
      return respondWithArchivedFile(c, stream)
    } catch (error) {
      return archivedFileError(c, error)
    }
  })

  // A play address for an external player, which opens it without the web session.
  routes.post('/media-files/:fileId/play-addresses', async (c) => {
    const params = fileParamsSchema.safeParse(c.req.param())
    if (!params.success) return problem(c, 404, 'not-found', 'File not found')
    const address = await issuePlayAddress(c.get('deps'), playTicketSecret(c), {
      userId: c.get('principal').userId,
      fileId: params.data.fileId,
      playBase: `${new URL(c.req.url).origin}/api/play`,
    })
    c.header('Cache-Control', 'private, no-store')
    return c.json(address, 201)
  })
}

/** Plays a play address: the signed ticket is the credential, so it sits before sign-in. */
export function registerPublicPlayRoutes(routes: Hono<LibraryEnv>) {
  const play = async (c: Context<LibraryEnv>) => {
    let ticket: Awaited<ReturnType<typeof verifyStremioTicket>>
    try {
      ticket = await verifyStremioTicket(playTicketSecret(c), c.req.param('ticket') ?? '')
      if (ticket.kind !== 'play') throw new InvalidStremioTicketError()
    } catch (error) {
      if (error instanceof InvalidStremioTicketError) return problem(c, 404, 'not-found', error.message)
      throw error
    }
    try {
      const stream = await openArchivedFile(c.get('deps'), credentialsSecret(c), {
        storageId: ticket.storageId,
        objectKey: ticket.objectKey,
        range: c.req.header('Range'),
        method: c.req.method === 'HEAD' ? 'HEAD' : 'GET',
      })
      return respondWithArchivedFile(c, stream)
    } catch (error) {
      return archivedFileError(c, error)
    }
  }
  routes.get('/play/:ticket', play)
  routes.get('/play/:ticket/:fileName', play)
}

/** The Stremio addon's signing secret, which play tickets share. */
export function playTicketSecret(c: { env: Env }): string {
  return c.env.downloadResourceRefSecret
}

function representation(record: MediaFileRecord): MediaFile {
  return {
    id: record.id,
    tmdbId: record.tmdbId,
    imdbId: record.imdbId,
    mediaType: record.mediaType,
    seasonNumber: record.seasonNumber,
    episodeNumber: record.episodeNumber,
    storageId: record.storageId,
    objectKey: record.objectKey,
    fileName: record.fileName,
    sizeBytes: record.sizeBytes,
    quality: record.quality,
    createdAt: new Date(record.createdAt).toISOString(),
  }
}
