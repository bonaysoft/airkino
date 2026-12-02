import {
  checkStorageHealth,
  createStorage,
  deleteStorage,
  getStorage,
  getStorageChoice,
  listStorageChoices,
  listStorages,
  parseStorageEtag,
  storageEtag,
  updateStorage,
} from '@server/usecases/storages'
import type { StorageChoice, StorageSummary } from '@shared/types'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from './context'
import { isAdministrator, requireAdminMiddleware } from './middleware'
import { pageRepresentation, problem, requireMergePatch, setPageLinks } from './protocol'

const storageIdSchema = z.object({ storageId: z.string().uuid() })

const listQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
})

const credentialsSchema = z
  .object({
    accessKeyId: z.string().trim().min(1).max(256).optional(),
    secretAccessKey: z.string().trim().min(1).max(512).optional(),
    sessionToken: z.string().trim().max(4096).optional(),
    apiKey: z.string().trim().min(1).max(2048).optional(),
    clientId: z.string().trim().min(1).max(512).optional(),
    clientSecret: z.string().trim().max(512).optional(),
    refreshToken: z.string().trim().min(1).max(4096).optional(),
    tenantId: z.string().trim().max(256).optional(),
    tokenEndpoint: z.string().trim().url().optional(),
  })
  .strict()

const createStorageSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    kind: z.enum(['s3', 'zpan', 'google_drive', 'onedrive']),
    endpoint: z.string().trim().url().optional(),
    bucket: z.string().trim().min(1).max(255).optional(),
    region: z.string().trim().min(1).max(64).default('auto'),
    prefix: z.string().trim().max(512).nullable().optional(),
    forcePathStyle: z.boolean().optional(),
    isDefault: z.boolean().optional(),
    isEnabled: z.boolean().optional(),
    credentials: credentialsSchema,
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.kind === 's3') {
      if (!value.endpoint) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['endpoint'], message: 'S3 storage requires endpoint.' })
      }
      if (!value.bucket) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['bucket'], message: 'S3 storage requires bucket.' })
      }
      if (!value.credentials.accessKeyId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['credentials', 'accessKeyId'],
          message: 'S3 storage requires accessKeyId.',
        })
      }
      if (!value.credentials.secretAccessKey) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['credentials', 'secretAccessKey'],
          message: 'S3 storage requires secretAccessKey.',
        })
      }
    } else if (value.kind === 'zpan') {
      if (!value.endpoint) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['endpoint'], message: 'ZPan storage requires endpoint.' })
      }
      if (!value.credentials.apiKey) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['credentials', 'apiKey'],
          message: 'ZPan storage requires apiKey.',
        })
      }
    } else if (value.kind === 'google_drive') {
      if (!value.credentials.clientId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['credentials', 'clientId'],
          message: 'Google Drive storage requires clientId.',
        })
      }
      if (!value.credentials.clientSecret?.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['credentials', 'clientSecret'],
          message: 'Google Drive storage requires clientSecret.',
        })
      }
      if (!value.credentials.refreshToken) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['credentials', 'refreshToken'],
          message: 'Google Drive storage requires refreshToken.',
        })
      }
    } else if (value.kind === 'onedrive') {
      if (!value.credentials.clientId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['credentials', 'clientId'],
          message: 'OneDrive storage requires clientId.',
        })
      }
      if (!value.credentials.refreshToken) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['credentials', 'refreshToken'],
          message: 'OneDrive storage requires refreshToken.',
        })
      }
    }
  })

const patchStorageSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    endpoint: z.string().trim().url().optional(),
    bucket: z.string().trim().min(1).max(255).optional(),
    region: z.string().trim().min(1).max(64).optional(),
    prefix: z.string().trim().max(512).nullable().optional(),
    forcePathStyle: z.boolean().optional(),
    isDefault: z.boolean().optional(),
    isEnabled: z.boolean().optional(),
    credentials: credentialsSchema.partial().nullable().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, { message: 'At least one field must be provided.' })

export function registerStorageRoutes(routes: Hono<AppEnv>) {
  routes.get('/storages', async (c) => {
    const parsed = listQuerySchema.safeParse(c.req.query())
    if (!parsed.success) return validationProblem(c, parsed.error, 'query')
    const { page, pageSize } = parsed.data
    const deps = c.get('deps')
    let result: { items: StorageSummary[] | StorageChoice[]; total: number }
    if (isAdministrator(c)) {
      result = await listStorages(deps, parsed.data)
    } else {
      const choices = await listStorageChoices(deps)
      result = { items: choices.slice((page - 1) * pageSize, page * pageSize), total: choices.length }
    }
    setPageLinks(c, parsed.data, result.total)
    return c.json(pageRepresentation(result.items, page, pageSize, result.total))
  })

  routes.post('/storages', requireAdminMiddleware, async (c) => {
    const body = await readJsonBody(c)
    if (body === INVALID_JSON) return problem(c, 400, 'invalid-json', 'Request body must be valid JSON')
    const parsed = createStorageSchema.safeParse(body)
    if (!parsed.success) return validationProblem(c, parsed.error, 'body')

    const item = await createStorage(c.get('deps'), credentialsSecret(c), parsed.data)
    c.header('Location', `${new URL(c.req.url).origin}/api/storages/${item.id}`)
    c.header('ETag', storageEtag(item))
    c.header('Cache-Control', 'no-transform')
    if (prefersMinimal(c)) {
      c.header('Preference-Applied', 'return=minimal')
      return c.body(null, 204)
    }
    return c.json(item, 201)
  })

  routes.get('/storages/:storageId', async (c) => {
    const params = storageIdSchema.safeParse(c.req.param())
    if (!params.success) return validationProblem(c, params.error, 'path')
    if (!isAdministrator(c)) {
      const choice = await getStorageChoice(c.get('deps'), params.data.storageId)
      if (!choice) return problem(c, 404, 'not-found', 'Storage not found')
      return c.json(choice)
    }
    const item = await getStorage(c.get('deps'), params.data.storageId)
    if (!item) return problem(c, 404, 'not-found', 'Storage not found')
    c.header('ETag', storageEtag(item))
    c.header('Cache-Control', 'no-transform')
    return c.json(item)
  })

  routes.patch('/storages/:storageId', requireAdminMiddleware, async (c) => {
    const unsupported = requireMergePatch(c)
    if (unsupported) return unsupported
    const params = storageIdSchema.safeParse(c.req.param())
    if (!params.success) return validationProblem(c, params.error, 'path')

    const ifMatch = c.req.header('If-Match')?.trim()
    if (!ifMatch) {
      return problem(c, 428, 'precondition-required', 'Precondition required', 'If-Match header is required.')
    }
    const expectedUpdatedAt = parseStorageEtag(ifMatch, params.data.storageId)
    if (expectedUpdatedAt === null) {
      return problem(c, 412, 'precondition-failed', 'Precondition failed', 'If-Match ETag does not match.')
    }

    const body = await readJsonBody(c)
    if (body === INVALID_JSON) return problem(c, 400, 'invalid-json', 'Request body must be valid JSON')
    const parsed = patchStorageSchema.safeParse(body)
    if (!parsed.success) return validationProblem(c, parsed.error, 'body')

    const item = await updateStorage(
      c.get('deps'),
      credentialsSecret(c),
      params.data.storageId,
      expectedUpdatedAt,
      parsed.data,
    )
    if (!item) return problem(c, 404, 'not-found', 'Storage not found')

    c.header('ETag', storageEtag(item))
    c.header('Cache-Control', 'no-transform')
    if (prefersMinimal(c)) {
      c.header('Preference-Applied', 'return=minimal')
      return c.body(null, 204)
    }
    return c.json(item)
  })

  routes.delete('/storages/:storageId', requireAdminMiddleware, async (c) => {
    const params = storageIdSchema.safeParse(c.req.param())
    if (!params.success) return validationProblem(c, params.error, 'path')
    const ifMatch = c.req.header('If-Match')?.trim()
    let expectedUpdatedAt: number | undefined
    if (ifMatch) {
      const parsed = parseStorageEtag(ifMatch, params.data.storageId)
      if (parsed === null) {
        return problem(c, 412, 'precondition-failed', 'Precondition failed', 'If-Match ETag does not match.')
      }
      expectedUpdatedAt = parsed
    }
    const deleted = await deleteStorage(c.get('deps'), params.data.storageId, expectedUpdatedAt)
    if (!deleted) return problem(c, 404, 'not-found', 'Storage not found')
    return c.body(null, 204)
  })

  routes.get('/storages/:storageId/health', requireAdminMiddleware, async (c) => {
    const params = storageIdSchema.safeParse(c.req.param())
    if (!params.success) return validationProblem(c, params.error, 'path')
    const health = await checkStorageHealth(c.get('deps'), credentialsSecret(c), params.data.storageId)
    if (!health) return problem(c, 404, 'not-found', 'Storage not found')
    c.header('Cache-Control', 'private, no-store')
    return c.json(health)
  })
}

const INVALID_JSON = Symbol('invalid-json')

async function readJsonBody(c: Context<AppEnv>): Promise<unknown> {
  try {
    return await c.req.json()
  } catch {
    return INVALID_JSON
  }
}

export function credentialsSecret(c: Context<AppEnv>): string {
  const secret = c.env.connectorCredentialsSecret?.trim()
  if (!secret || secret.length < 32) {
    throw new Error('The connector credentials secret must be at least 32 characters.')
  }
  return secret
}

function prefersMinimal(c: Context<AppEnv>): boolean {
  const prefer = c.req.header('Prefer') ?? ''
  return prefer
    .split(',')
    .map((token) => token.trim().toLowerCase())
    .includes('return=minimal')
}

function validationProblem(c: Context<AppEnv>, error: z.ZodError, section: 'body' | 'query' | 'path') {
  const requestId = c.get('requestId') ?? crypto.randomUUID()
  const origin = new URL(c.req.url).origin
  return c.json(
    {
      type: `${origin}/problems/validation-error`,
      title: 'Request validation failed',
      status: 422,
      detail: 'One or more request values are invalid.',
      instance: `urn:request:${requestId}`,
      errors: error.issues.map((issue) => ({
        pointer: `#/${section}${issue.path.length ? `/${issue.path.map((segment) => String(segment).replaceAll('~', '~0').replaceAll('/', '~1')).join('/')}` : ''}`,
        detail: issue.message,
      })),
    },
    422,
    { 'Content-Type': 'application/problem+json', 'Request-Id': requestId },
  )
}
