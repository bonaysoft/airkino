import {
  InvalidDownloadUploadTokenError,
  UploadTokenScopeMismatchError,
  verifyDownloadUploadToken,
} from '@server/security/download-upload-token'
import {
  cancelDownloadUpload,
  completeDownloadUpload,
  createDownloadUpload,
  createDownloadUploadPartGrants,
  downloadUploadEtag,
  getDownloadUpload,
} from '@server/usecases/download-uploads'
import { IdempotencyConflictError } from '@server/usecases/resource-errors'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from './context'
import { problem } from './protocol'

const downloadIdParamSchema = z.object({ downloadId: z.string().uuid() })
const uploadParamsSchema = z.object({ downloadId: z.string().uuid(), uploadId: z.string().uuid() })

const createUploadSchema = z
  .object({
    fileName: z.string().trim().min(1).max(512),
    contentType: z.string().trim().max(255).nullable().optional(),
    totalBytes: z.number().int().positive(),
    partSizeBytes: z
      .number()
      .int()
      .positive()
      .max(100 * 1024 * 1024)
      .optional(),
    fileIdx: z.number().int().min(0).nullable().optional(),
    fileCount: z.number().int().positive().max(10_000).optional(),
  })
  .strict()

const partGrantsSchema = z
  .object({
    partNumbers: z.array(z.number().int().positive()).min(1).max(50),
  })
  .strict()

const completionSchema = z
  .object({
    parts: z
      .array(
        z
          .object({
            partNumber: z.number().int().positive(),
            etag: z.string().trim().min(1).max(256),
          })
          .strict(),
      )
      .min(1),
  })
  .strict()

export function registerDownloadUploadRoutes(routes: Hono<AppEnv>) {
  routes.post('/downloads/:downloadId/uploads', async (c) => {
    const params = downloadIdParamSchema.safeParse(c.req.param())
    if (!params.success) return problem(c, 422, 'validation-error', 'Invalid downloadId')

    const auth = await authenticateUploadToken(c)
    if (auth instanceof Response) return auth

    const body = await safeJson(c)
    if (body === INVALID_JSON) return problem(c, 400, 'invalid-json', 'Request body must be valid JSON')
    const parsed = createUploadSchema.safeParse(body)
    if (!parsed.success) return problem(c, 422, 'validation-error', 'Request validation failed')

    const idempotencyKey = c.req.header('Idempotency-Key')?.trim() || undefined
    if (idempotencyKey && idempotencyKey.length > 200) {
      return problem(c, 422, 'validation-error', 'Idempotency-Key is too long')
    }

    try {
      const { session, replayed } = await createDownloadUpload(
        c.get('deps'),
        credentialsSecret(c),
        auth,
        idempotencyKey,
        {
          downloadId: params.data.downloadId,
          ...parsed.data,
        },
      )
      c.header('Location', `${new URL(c.req.url).origin}/api/downloads/${params.data.downloadId}/uploads/${session.id}`)
      c.header('ETag', downloadUploadEtag(session))
      c.header('Cache-Control', 'no-transform')
      return c.json(session, replayed ? 200 : 201)
    } catch (error) {
      return mapUploadError(c, error)
    }
  })

  routes.get('/downloads/:downloadId/uploads/:uploadId', async (c) => {
    const params = uploadParamsSchema.safeParse(c.req.param())
    if (!params.success) return problem(c, 422, 'validation-error', 'Invalid path parameters')

    const auth = await authenticateUploadToken(c)
    if (auth instanceof Response) return auth

    try {
      const session = await getDownloadUpload(c.get('deps'), auth, params.data.downloadId, params.data.uploadId)
      c.header('ETag', downloadUploadEtag(session))
      c.header('Cache-Control', 'no-transform')
      return c.json(session)
    } catch (error) {
      return mapUploadError(c, error)
    }
  })

  routes.post('/downloads/:downloadId/uploads/:uploadId/part-grants', async (c) => {
    const params = uploadParamsSchema.safeParse(c.req.param())
    if (!params.success) return problem(c, 422, 'validation-error', 'Invalid path parameters')

    const auth = await authenticateUploadToken(c)
    if (auth instanceof Response) return auth

    const body = await safeJson(c)
    if (body === INVALID_JSON) return problem(c, 400, 'invalid-json', 'Request body must be valid JSON')
    const parsed = partGrantsSchema.safeParse(body)
    if (!parsed.success) return problem(c, 422, 'validation-error', 'Request validation failed')

    try {
      const result = await createDownloadUploadPartGrants(
        c.get('deps'),
        credentialsSecret(c),
        auth,
        params.data.downloadId,
        params.data.uploadId,
        parsed.data.partNumbers,
      )
      c.header('Cache-Control', 'private, no-store')
      return c.json(result, 201)
    } catch (error) {
      return mapUploadError(c, error)
    }
  })

  routes.put('/downloads/:downloadId/uploads/:uploadId/completion', async (c) => {
    const params = uploadParamsSchema.safeParse(c.req.param())
    if (!params.success) return problem(c, 422, 'validation-error', 'Invalid path parameters')

    const auth = await authenticateUploadToken(c)
    if (auth instanceof Response) return auth

    const body = await safeJson(c)
    if (body === INVALID_JSON) return problem(c, 400, 'invalid-json', 'Request body must be valid JSON')
    const parsed = completionSchema.safeParse(body)
    if (!parsed.success) return problem(c, 422, 'validation-error', 'Request validation failed')

    try {
      const { session, created } = await completeDownloadUpload(
        c.get('deps'),
        credentialsSecret(c),
        auth,
        params.data.downloadId,
        params.data.uploadId,
        parsed.data.parts,
      )
      c.header(
        'Location',
        `${new URL(c.req.url).origin}/api/downloads/${params.data.downloadId}/uploads/${params.data.uploadId}/completion`,
      )
      c.header('ETag', downloadUploadEtag(session))
      c.header('Cache-Control', 'no-transform')
      return c.json(session, created ? 201 : 200)
    } catch (error) {
      return mapUploadError(c, error)
    }
  })

  routes.put('/downloads/:downloadId/uploads/:uploadId/cancellation', async (c) => {
    const params = uploadParamsSchema.safeParse(c.req.param())
    if (!params.success) return problem(c, 422, 'validation-error', 'Invalid path parameters')

    const auth = await authenticateUploadToken(c)
    if (auth instanceof Response) return auth

    try {
      const { session, created } = await cancelDownloadUpload(
        c.get('deps'),
        credentialsSecret(c),
        auth,
        params.data.downloadId,
        params.data.uploadId,
      )
      c.header(
        'Location',
        `${new URL(c.req.url).origin}/api/downloads/${params.data.downloadId}/uploads/${params.data.uploadId}/cancellation`,
      )
      c.header('ETag', downloadUploadEtag(session))
      c.header('Cache-Control', 'no-transform')
      return c.json(session, created ? 201 : 200)
    } catch (error) {
      return mapUploadError(c, error)
    }
  })
}

const INVALID_JSON = Symbol('invalid-json')

async function safeJson(c: Context<AppEnv>): Promise<unknown> {
  try {
    return await c.req.json()
  } catch {
    return INVALID_JSON
  }
}

export async function authenticateUploadToken(c: Context<AppEnv>) {
  const header = c.req.header('Authorization') ?? ''
  const match = header.match(/^Bearer\s+(.+)$/iu)
  if (!match?.[1]) {
    c.header('WWW-Authenticate', 'Bearer realm="airkino-upload"')
    return problem(c, 401, 'authentication-required', 'Upload bearer token is required')
  }
  try {
    return await verifyDownloadUploadToken(uploadTokenSecret(c), match[1])
  } catch (error) {
    if (error instanceof InvalidDownloadUploadTokenError) {
      c.header('WWW-Authenticate', 'Bearer realm="airkino-upload", error="invalid_token"')
      return problem(c, 401, 'invalid-token', error.message)
    }
    throw error
  }
}

export function mapUploadError(c: Context<AppEnv>, error: unknown) {
  if (error instanceof UploadTokenScopeMismatchError) {
    return problem(c, 403, 'forbidden', error.message)
  }
  if (error instanceof IdempotencyConflictError) {
    return problem(c, 422, 'idempotency-conflict', error.message)
  }
  throw error
}

function uploadTokenSecret(c: Context<AppEnv>): string {
  const secret = c.env.DOWNLOAD_RESOURCE_REF_SECRET?.trim() || c.env.CONNECTOR_CREDENTIALS_SECRET?.trim()
  if (!secret || secret.length < 16) {
    throw new Error('DOWNLOAD_RESOURCE_REF_SECRET or CONNECTOR_CREDENTIALS_SECRET is required.')
  }
  return secret
}

function credentialsSecret(c: Context<AppEnv>): string {
  const secret = c.env.CONNECTOR_CREDENTIALS_SECRET?.trim()
  if (!secret || secret.length < 32) {
    throw new Error('CONNECTOR_CREDENTIALS_SECRET must be at least 32 characters.')
  }
  return secret
}
