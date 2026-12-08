import { readResourceConfig } from '@server/config'
import type { Env } from '@server/env'
import {
  isAdministrator,
  pageRepresentation,
  problem,
  requireAdminMiddleware,
  requireMergePatch,
  setPageLinks,
} from '@server/kernel/http'
import type { StorageChoice, StorageSummary } from '@shared/types/storage'
import { type Context, Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { z } from 'zod'
import { ZpanOAuthError } from '../ports'
import {
  completeGoogleDriveAuthorization,
  GoogleDriveAuthorizationError,
  startGoogleDriveAuthorization,
} from '../usecases/google-drive-authorization'
import {
  checkStorageHealth,
  createStorage,
  deleteStorage,
  getStorage,
  getStorageChoice,
  listStorageChoices,
  listStorages,
  parseStorageEtag,
  StorageValidationError,
  storageEtag,
  updateStorage,
} from '../usecases/storages'
import {
  completeZpanAuthorization,
  startZpanAuthorization,
  ZpanAuthorizationError,
} from '../usecases/zpan-authorization'
import type { StorageEnv } from './env'

const storageIdSchema = z.object({ storageId: z.string().uuid() })

const listQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
})

const googleDriveAuthorizationSchema = z
  .object({
    clientId: z.string().trim().min(1).max(512),
    clientSecret: z.string().trim().min(1).max(512),
  })
  .strict()

const credentialsSchema = z
  .object({
    accessKeyId: z.string().trim().min(1).max(256).optional(),
    secretAccessKey: z.string().trim().min(1).max(512).optional(),
    sessionToken: z.string().trim().max(4096).optional(),
    authorization: z.string().trim().min(1).max(8192).optional(),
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
    capacityBytes: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable().optional(),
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
      if (!value.credentials.authorization) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['credentials', 'authorization'],
          message: 'ZPan storage requires the authorization from authorizing Airtrove in ZPan.',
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
    if (value.kind !== 's3' && value.capacityBytes != null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['capacityBytes'],
        message: 'Capacity limit is only supported for S3 storages.',
      })
    }
  })

const patchStorageSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    endpoint: z.string().trim().url().optional(),
    bucket: z.string().trim().min(1).max(255).optional(),
    region: z.string().trim().min(1).max(64).optional(),
    prefix: z.string().trim().max(512).nullable().optional(),
    capacityBytes: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable().optional(),
    forcePathStyle: z.boolean().optional(),
    isDefault: z.boolean().optional(),
    isEnabled: z.boolean().optional(),
    credentials: credentialsSchema.partial().nullable().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, { message: 'At least one field must be provided.' })

export const storageRoutes = new Hono<StorageEnv>()
registerStorageRoutes(storageRoutes)

function registerStorageRoutes(routes: Hono<StorageEnv>) {
  routes.post('/storages/google-drive/authorizations', requireAdminMiddleware, async (c) => {
    const body = await readJsonBody(c)
    if (body === INVALID_JSON) return problem(c, 400, 'invalid-json', 'Request body must be valid JSON')
    const parsed = googleDriveAuthorizationSchema.safeParse(body)
    if (!parsed.success) return validationProblem(c, parsed.error, 'body')
    const { appOrigin } = readResourceConfig(c.env)
    const started = await startGoogleDriveAuthorization(c.get('deps'), credentialsSecret(c), {
      clientId: parsed.data.clientId,
      clientSecret: parsed.data.clientSecret,
      redirectUri: googleDriveRedirectUri(appOrigin),
    })
    setCookie(c, GOOGLE_DRIVE_AUTHORIZATION_COOKIE, started.transaction, {
      path: GOOGLE_DRIVE_COOKIE_PATH,
      httpOnly: true,
      secure: appOrigin.startsWith('https:'),
      sameSite: 'Lax',
      maxAge: Math.floor((started.expiresAt - Date.now()) / 1000),
    })
    c.header('Location', started.authorizationUrl)
    c.header('Cache-Control', 'no-store')
    return c.json({ authorizationUrl: started.authorizationUrl }, 201)
  })

  routes.get('/storages/google-drive/callback', requireAdminMiddleware, async (c) => {
    const { appOrigin } = readResourceConfig(c.env)
    const transaction = getCookie(c, GOOGLE_DRIVE_AUTHORIZATION_COOKIE)
    deleteCookie(c, GOOGLE_DRIVE_AUTHORIZATION_COOKIE, { path: GOOGLE_DRIVE_COOKIE_PATH })
    try {
      const granted = await completeGoogleDriveAuthorization(c.get('deps'), credentialsSecret(c), {
        transaction,
        state: c.req.query('state'),
        code: c.req.query('code'),
        error: c.req.query('error'),
        errorDescription: c.req.query('error_description'),
        redirectUri: googleDriveRedirectUri(appOrigin),
      })
      return authorizationPage(c, appOrigin, GOOGLE_DRIVE_AUTHORIZATION_CHANNEL, 'Google authorization', {
        type: GOOGLE_DRIVE_AUTHORIZATION_CHANNEL,
        ...granted,
      })
    } catch (error) {
      return authorizationPage(c, appOrigin, GOOGLE_DRIVE_AUTHORIZATION_CHANNEL, 'Google authorization', {
        type: GOOGLE_DRIVE_AUTHORIZATION_CHANNEL,
        error: googleDriveAuthorizationFailure(error),
      })
    }
  })

  routes.get('/storages/zpan/authorize', requireAdminMiddleware, async (c) => {
    const { appOrigin } = readResourceConfig(c.env)
    try {
      const started = await startZpanAuthorization(c.get('deps'), credentialsSecret(c), {
        endpoint: c.req.query('endpoint') ?? '',
        redirectUri: zpanRedirectUri(appOrigin),
      })
      setCookie(c, ZPAN_AUTHORIZATION_COOKIE, started.transaction, {
        path: ZPAN_COOKIE_PATH,
        httpOnly: true,
        secure: appOrigin.startsWith('https:'),
        sameSite: 'Lax',
        maxAge: Math.floor((started.expiresAt - Date.now()) / 1000),
      })
      return c.redirect(started.authorizationUrl, 302)
    } catch (error) {
      return zpanAuthorizationResult(c, appOrigin, { error: zpanAuthorizationFailure(error) })
    }
  })

  routes.get('/storages/zpan/callback', requireAdminMiddleware, async (c) => {
    const { appOrigin } = readResourceConfig(c.env)
    const transaction = getCookie(c, ZPAN_AUTHORIZATION_COOKIE)
    deleteCookie(c, ZPAN_AUTHORIZATION_COOKIE, { path: ZPAN_COOKIE_PATH })
    try {
      const completed = await completeZpanAuthorization(c.get('deps'), credentialsSecret(c), {
        transaction,
        state: c.req.query('state'),
        code: c.req.query('code'),
        error: c.req.query('error'),
        errorDescription: c.req.query('error_description'),
        redirectUri: zpanRedirectUri(appOrigin),
      })
      return zpanAuthorizationResult(c, appOrigin, completed)
    } catch (error) {
      return zpanAuthorizationResult(c, appOrigin, { error: zpanAuthorizationFailure(error) })
    }
  })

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

    let item: StorageSummary | null
    try {
      item = await updateStorage(
        c.get('deps'),
        credentialsSecret(c),
        params.data.storageId,
        expectedUpdatedAt,
        parsed.data,
      )
    } catch (error) {
      if (error instanceof StorageValidationError) {
        return fieldValidationProblem(c, error.field, error.message)
      }
      throw error
    }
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

const ZPAN_AUTHORIZATION_COOKIE = 'zpan_authorization'
const ZPAN_COOKIE_PATH = '/api/storages/zpan'
const GOOGLE_DRIVE_AUTHORIZATION_COOKIE = 'google_drive_authorization'
const GOOGLE_DRIVE_AUTHORIZATION_CHANNEL = 'google-drive-authorization'
const GOOGLE_DRIVE_COOKIE_PATH = '/api/storages/google-drive'

function zpanRedirectUri(appOrigin: string): string {
  return `${appOrigin}/api/storages/zpan/callback`
}

function googleDriveRedirectUri(appOrigin: string): string {
  return `${appOrigin}/api/storages/google-drive/callback`
}

function zpanAuthorizationFailure(error: unknown): string {
  if (error instanceof ZpanAuthorizationError || error instanceof ZpanOAuthError) return error.message
  logAuthorizationFailure('storage.zpan.authorization.failed', error)
  return 'The ZPan authorization could not be completed.'
}

function googleDriveAuthorizationFailure(error: unknown): string {
  if (error instanceof GoogleDriveAuthorizationError) return error.message
  logAuthorizationFailure('storage.google-drive.authorization.failed', error)
  return 'The Google authorization could not be completed.'
}

function logAuthorizationFailure(event: string, error: unknown): void {
  console.error(
    JSON.stringify({
      event,
      errorClass: error instanceof Error ? error.name : 'UnknownError',
      message: error instanceof Error ? error.message : String(error),
    }),
  )
}

function zpanAuthorizationResult(
  c: Context<StorageEnv>,
  appOrigin: string,
  result: { endpoint: string; authorization: string } | { error: string },
) {
  return authorizationPage(c, appOrigin, 'zpan-authorization', 'ZPan authorization', {
    type: 'zpan-authorization',
    ...result,
  })
}

function authorizationPage(
  c: Context<StorageEnv>,
  appOrigin: string,
  channel: string,
  title: string,
  message: { type: string; error?: string },
) {
  const json = JSON.stringify(message).replace(/</gu, '\\u003c')
  const text = message.error ?? 'Airtrove is authorized. You can close this window.'
  c.header('Cache-Control', 'no-store')
  c.header('Referrer-Policy', 'no-referrer')
  return c.html(
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title></head><body style="font-family:system-ui,sans-serif;padding:24px"><p>${escapeHtml(text)}</p><script>(function(){var m=${json};try{var c=new BroadcastChannel(${JSON.stringify(channel)});c.postMessage(m);c.close();}catch(e){}if(window.opener){window.opener.postMessage(m,${JSON.stringify(appOrigin)});}window.close();})();</script></body></html>`,
  )
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/gu, (char) => `&#${char.charCodeAt(0)};`)
}

const INVALID_JSON = Symbol('invalid-json')

async function readJsonBody(c: Context<StorageEnv>): Promise<unknown> {
  try {
    return await c.req.json()
  } catch {
    return INVALID_JSON
  }
}

export function credentialsSecret(c: { env: Env }): string {
  const secret = c.env.connectorCredentialsSecret?.trim()
  if (!secret || secret.length < 32) {
    throw new Error('The connector credentials secret must be at least 32 characters.')
  }
  return secret
}

function prefersMinimal(c: Context<StorageEnv>): boolean {
  const prefer = c.req.header('Prefer') ?? ''
  return prefer
    .split(',')
    .map((token) => token.trim().toLowerCase())
    .includes('return=minimal')
}

function fieldValidationProblem(c: Context<StorageEnv>, field: string, detail: string) {
  const requestId = c.get('requestId') ?? crypto.randomUUID()
  const origin = new URL(c.req.url).origin
  const escaped = field.replaceAll('~', '~0').replaceAll('/', '~1')
  return c.json(
    {
      type: `${origin}/problems/validation-error`,
      title: 'Request validation failed',
      status: 422,
      detail: 'One or more request values are invalid.',
      instance: `urn:request:${requestId}`,
      errors: [{ pointer: `#/body/${escaped}`, detail }],
    },
    422,
    { 'Content-Type': 'application/problem+json', 'Request-Id': requestId },
  )
}

function validationProblem(c: Context<StorageEnv>, error: z.ZodError, section: 'body' | 'query' | 'path') {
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
