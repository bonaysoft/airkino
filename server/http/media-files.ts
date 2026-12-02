import { zValidator } from '@hono/zod-validator'
import { openIndexedFile } from '@server/usecases/download-streams'
import type { MediaFileRecord } from '@server/usecases/ports'
import { MEDIA_FILE_MEDIA_TYPES, type MediaFile } from '@shared/types'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from './context'
import { credentialsSecret, respondWithStream, streamError } from './download-streams'
import { requireAdminMiddleware } from './middleware'
import { pageRepresentation, problem, setPageLinks } from './protocol'

const fileParamsSchema = z.object({ fileId: z.string().uuid() })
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

export function registerMediaFileRoutes(routes: Hono<AppEnv>) {
  routes.get('/media-files', requireAdminMiddleware, zValidator('query', listQuerySchema), async (c) => {
    const query = c.req.valid('query')
    const result = await c.get('deps').mediaFilesRepo.list(query)
    setPageLinks(c, query, result.total)
    return c.json(pageRepresentation(result.items.map(representation), query.page, query.pageSize, result.total))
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
      return respondWithStream(c, stream)
    } catch (error) {
      return streamError(c, error)
    }
  })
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
    infoHash: record.infoHash,
    fileIdx: record.fileIdx,
    downloadId: record.downloadId,
    createdAt: new Date(record.createdAt).toISOString(),
  }
}
