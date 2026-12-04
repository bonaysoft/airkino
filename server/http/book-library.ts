import { zValidator } from '@hono/zod-validator'
import {
  type BookLibraryLinks,
  getLibraryBook,
  isBookKey,
  listLibraryBooks,
  openLibraryBookFile,
  saveBookProgress,
} from '@server/usecases/book-files'
import { ResourceConflictError, ResourceNotFoundError } from '@server/usecases/resource-errors'
import { BOOK_FORMATS } from '@shared/types'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from './context'
import { credentialsSecret, respondWithStream, streamError } from './download-streams'
import { problem } from './protocol'

const bookKeyParamsSchema = z.object({
  mediaKey: z.string().trim().refine(isBookKey, 'An Open Library work identifier is required'),
})
const progressParamsSchema = bookKeyParamsSchema.extend({ format: z.enum(BOOK_FORMATS) })
const progressSchema = z
  .object({
    fileId: z.string().uuid(),
    location: z.string().trim().min(1).max(2000),
    fraction: z.number().min(0).max(1),
    chapter: z.string().trim().max(300).nullable().optional(),
  })
  .strict()
const fileParamsSchema = z.object({ fileId: z.string().uuid() })

function libraryLinks(c: Context<AppEnv>): BookLibraryLinks {
  const api = `${new URL(c.req.url).origin}/api`
  return {
    fileContent: (fileId) => `${api}/book-library/files/${fileId}/content`,
    fileDownload: (fileId) => `${api}/book-library/files/${fileId}/content?download=1`,
  }
}

/** Books → Library: the books the drive holds, reading and listening to them, and where each member is. */
export function registerBookLibraryRoutes(routes: Hono<AppEnv>) {
  routes.get('/book-library/books', async (c) =>
    c.json({ items: await listLibraryBooks(c.get('deps'), c.get('user').id) }),
  )

  routes.get('/book-library/books/:mediaKey', zValidator('param', bookKeyParamsSchema), async (c) => {
    const book = await getLibraryBook(c.get('deps'), c.get('user').id, c.req.valid('param').mediaKey, libraryLinks(c))
    return book ? c.json(book) : problem(c, 404, 'not-found', 'The library holds none of this book')
  })

  routes.put(
    '/book-library/books/:mediaKey/progress/:format',
    zValidator('param', progressParamsSchema),
    zValidator('json', progressSchema),
    async (c) => {
      const { mediaKey, format } = c.req.valid('param')
      try {
        return c.json(await saveBookProgress(c.get('deps'), c.get('user').id, mediaKey, format, c.req.valid('json')))
      } catch (error) {
        if (error instanceof ResourceNotFoundError) return problem(c, 404, 'not-found', error.message)
        if (error instanceof ResourceConflictError) return problem(c, 409, 'book-format-mismatch', error.message)
        throw error
      }
    },
  )

  routes.on(['GET', 'HEAD'], '/book-library/files/:fileId/content', async (c) => {
    const params = fileParamsSchema.safeParse(c.req.param())
    if (!params.success) return problem(c, 404, 'not-found', 'Book file not found')
    try {
      const opened = await openLibraryBookFile(c.get('deps'), credentialsSecret(c), {
        fileId: params.data.fileId,
        range: c.req.header('Range'),
        method: c.req.method === 'HEAD' ? 'HEAD' : 'GET',
        download: c.req.query('download') === '1',
      })
      const response = respondWithStream(c, opened.stream)
      if (opened.stream.kind === 'redirect') return response
      const headers = new Headers(response.headers)
      // A proxied file names its kind, so the reader and the audio element know it.
      if (!headers.get('Content-Type') || headers.get('Content-Type') === 'application/octet-stream') {
        headers.set('Content-Type', opened.contentType)
      }
      if (c.req.query('download') === '1') {
        headers.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(opened.fileName)}`)
      }
      return new Response(response.body, { status: response.status, headers })
    } catch (error) {
      if (error instanceof ResourceNotFoundError) return problem(c, 404, 'not-found', error.message)
      return streamError(c, error)
    }
  })
}
