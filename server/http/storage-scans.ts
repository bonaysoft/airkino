import { zValidator } from '@hono/zod-validator'
import type { StorageScanRecord } from '@server/usecases/ports'
import { createStorageScan, getStorageScan, listStorageScans } from '@server/usecases/storage-scans'
import { STORAGE_SCAN_COLLECTION_TYPES, type StorageScan } from '@shared/types'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from './context'
import { requireAdminMiddleware } from './middleware'
import { pageRepresentation, problem, setPageLinks } from './protocol'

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

export function registerStorageScanRoutes(routes: Hono<AppEnv>) {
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
    lastError: record.lastError,
    createdAt: new Date(record.createdAt).toISOString(),
    finishedAt: record.finishedAt === null ? null : new Date(record.finishedAt).toISOString(),
  }
}
