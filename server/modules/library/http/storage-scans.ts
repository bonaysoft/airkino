import { zValidator } from '@hono/zod-validator'
import { pageRepresentation, problem, requireAdminMiddleware, setPageLinks } from '@server/kernel/http'
import { credentialsSecret } from '@server/modules/storage'
import { STORAGE_SCAN_COLLECTION_TYPES, type StorageScan, type StorageScanFile } from '@shared/types/library'
import { Hono } from 'hono'
import { z } from 'zod'
import type { StorageScanFileRecord } from '../ports'
import { listUnidentifiedFiles, matchScanFile, scanFileCandidates, skipScanFile } from '../usecases/scan-matches'
import { createStorageScan, getStorageScan, listStorageScans, type StorageScanRecord } from '../usecases/storage-scans'
import { storageUsage } from '../usecases/storage-usage'
import type { StorageScanEnv } from './env'

const createSchema = z
  .object({
    storageId: z.string().trim().min(1).max(200),
    path: z.string().trim().max(1000).default(''),
    collectionType: z.enum(STORAGE_SCAN_COLLECTION_TYPES),
  })
  .strict()
const listQuerySchema = z
  .object({
    page: z.coerce.number().int().positive().default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict()
const paramsSchema = z.object({ scanId: z.string().uuid() })
const fileParamsSchema = z.object({ fileId: z.string().uuid() })
const fileListQuerySchema = z.object({ storageId: z.string().trim().min(1).max(200).optional() }).strict()
const tmdbId = z.number().int().positive()
const matchSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('movie'), tmdbId }).strict(),
  z
    .object({
      kind: z.literal('tv'),
      tmdbId,
      seasonNumber: z.number().int().min(0),
      episodeNumber: z.number().int().positive(),
    })
    .strict(),
])

/**
 * Storage scans, the files they could not identify and the storages' usage. The scan routes come
 * before the file routes, as they did when each was registered on its own.
 */
export const storageScanRoutes = new Hono<StorageScanEnv>()
registerStorageScanRoutes(storageScanRoutes)
registerStorageScanFileRoutes(storageScanRoutes)

function registerStorageScanRoutes(routes: Hono<StorageScanEnv>) {
  routes.post('/storage-scans', requireAdminMiddleware, zValidator('json', createSchema), async (c) => {
    const scan = await createStorageScan(c.get('deps'), { ...c.req.valid('json'), requestedByUserId: c.get('user').id })
    c.header('Location', `/api/storage-scans/${scan.id}`)
    return c.json(representation(scan), 201)
  })

  routes.get('/storage-scans', requireAdminMiddleware, zValidator('query', listQuerySchema), async (c) => {
    const query = c.req.valid('query')
    const result = await listStorageScans(c.get('deps'), query)
    setPageLinks(c, query, result.total)
    return c.json(pageRepresentation(result.items.map(representation), query.page, query.pageSize, result.total))
  })

  routes.get('/storage-scans/:scanId', requireAdminMiddleware, zValidator('param', paramsSchema), async (c) => {
    const scan = await getStorageScan(c.get('deps'), c.req.valid('param').scanId)
    if (!scan) return problem(c, 404, 'not-found', 'Storage scan not found')
    return c.json(representation(scan))
  })
}

/**
 * The match workspace (G19): video files scans could not identify, the system's guesses for
 * each, and matching or skipping one. Also the capacity report Admin › Overview and Storages show.
 */
function registerStorageScanFileRoutes(routes: Hono<StorageScanEnv>) {
  routes.get('/storage-scan-files', requireAdminMiddleware, zValidator('query', fileListQuerySchema), async (c) => {
    const items = await listUnidentifiedFiles(c.get('deps'), c.req.valid('query'))
    return c.json({ items: items.map(fileRepresentation) })
  })

  routes.get(
    '/storage-scan-files/:fileId/candidates',
    requireAdminMiddleware,
    zValidator('param', fileParamsSchema),
    async (c) => c.json({ items: await scanFileCandidates(c.get('deps'), c.req.valid('param').fileId) }),
  )

  routes.post(
    '/storage-scan-files/:fileId/match',
    requireAdminMiddleware,
    zValidator('param', fileParamsSchema),
    zValidator('json', matchSchema),
    async (c) => {
      const file = await matchScanFile(c.get('deps'), c.req.valid('param').fileId, c.req.valid('json'))
      return c.json(fileRepresentation(file))
    },
  )

  routes.post(
    '/storage-scan-files/:fileId/skip',
    requireAdminMiddleware,
    zValidator('param', fileParamsSchema),
    async (c) => c.json(fileRepresentation(await skipScanFile(c.get('deps'), c.req.valid('param').fileId))),
  )

  routes.get('/storage-usage', requireAdminMiddleware, async (c) =>
    c.json(await storageUsage(c.get('deps'), credentialsSecret(c))),
  )
}

function fileRepresentation(record: StorageScanFileRecord): StorageScanFile {
  return {
    id: record.id,
    scanId: record.scanId,
    storageId: record.storageId,
    path: record.path,
    name: record.name,
    sizeBytes: record.sizeBytes,
    collectionType: record.collectionType,
    status: record.status,
    reason: record.reason,
    error: record.error,
    guess: record.guess,
    guessed: record.guessed,
    media: record.media,
    match: record.match,
    scannedAt: new Date(record.updatedAt).toISOString(),
  }
}

function representation(record: StorageScanRecord): StorageScan {
  return {
    id: record.id,
    storageId: record.storageId,
    path: record.path,
    collectionType: record.collectionType,
    status: record.status,
    addedCount: record.addedCount,
    updatedCount: record.updatedCount,
    failedCount: record.failedCount,
    unidentifiedCount: record.unidentifiedCount,
    lastError: record.lastError,
    createdAt: new Date(record.createdAt).toISOString(),
    finishedAt: record.finishedAt === null ? null : new Date(record.finishedAt).toISOString(),
  }
}
