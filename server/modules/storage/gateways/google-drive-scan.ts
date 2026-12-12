import type { StorageScanFileMedia } from '@shared/types/storage'
import { z } from 'zod'
import type { StorageChange, StorageChanges, StoredFile } from '../ports'
import { joinPath } from './folder-walk'

export const FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder'
export const FILE_FIELDS = 'id,name,mimeType,size,version,videoMediaMetadata'
const MAX_CHANGE_PAGES = 10
const MAX_CHANGES = 1000
export const identifier = z.string().regex(/\S/u)
export const scanFile = z.object({
  id: identifier,
  name: identifier,
  mimeType: identifier,
  size: z.string().regex(/^\d+$/u).optional(),
  version: z.string().optional(),
  videoMediaMetadata: z
    .object({
      width: z.number().optional(),
      height: z.number().optional(),
      durationMillis: z.string().optional(),
    })
    .optional(),
})
export type DriveFile = z.infer<typeof scanFile>

export function storedFile(file: DriveFile, path: string): StoredFile {
  return {
    key: joinPath(path, file.name),
    objectId: file.id,
    name: file.name,
    sizeBytes: Number(file.size ?? 0),
    ...(file.version && /^\d+$/u.test(file.version)
      ? { revision: JSON.stringify(['google_drive', file.id, file.version]) }
      : {}),
    ...driveMedia(file),
  }
}

function driveMedia(file: DriveFile): { media?: StorageScanFileMedia } {
  const video = file.videoMediaMetadata
  if (!video) return {}
  const millis = Number(video.durationMillis)
  return {
    media: {
      width: video.width ?? null,
      height: video.height ?? null,
      durationSeconds: Number.isFinite(millis) && millis > 0 ? Math.round(millis / 1000) : null,
      videoCodec: null,
      audioCodec: null,
      audioChannels: null,
    },
  }
}

export const driveRoot = z.object({
  id: identifier,
  driveId: identifier.optional(),
  mimeType: z.literal(FOLDER_MIME_TYPE),
  trashed: z.literal(false),
})
export const driveAccount = z.object({ user: z.object({ permissionId: identifier }) })

const checkpointSchema = z.object({
  rootId: identifier,
  driveId: identifier.nullable(),
  permissionId: identifier,
  pageToken: identifier,
})
export type DriveScope = Omit<z.infer<typeof checkpointSchema>, 'pageToken'>

function changeToken(checkpoint: string, scope: DriveScope): string | null {
  const result = checkpointSchema.safeParse(JSON.parse(checkpoint))
  if (!result.success) return null
  const { rootId, driveId, permissionId, pageToken } = result.data
  return rootId === scope.rootId && driveId === scope.driveId && permissionId === scope.permissionId ? pageToken : null
}

const changePage = z.object({
  nextPageToken: identifier.optional(),
  newStartPageToken: identifier.optional(),
  changes: z
    .array(
      z.object({
        changeType: z.literal('file'),
        fileId: identifier,
        removed: z.boolean(),
        file: scanFile.extend({ trashed: z.boolean(), parents: z.array(identifier).optional() }).optional(),
      }),
    )
    .max(MAX_CHANGES),
})

export function changeParams(scope: DriveScope, fields: string) {
  const params = new URLSearchParams({ supportsAllDrives: 'true', fields })
  if (scope.driveId) params.set('driveId', scope.driveId)
  return params
}

export async function readDriveChanges(
  scope: DriveScope,
  checkpoint: string,
  readPage: (params: URLSearchParams) => Promise<unknown>,
): Promise<StorageChanges | null> {
  const start = changeToken(checkpoint, scope)
  let token = start
  const params = changeParams(
    scope,
    `nextPageToken,newStartPageToken,changes(changeType,fileId,removed,file(${FILE_FIELDS},trashed,parents))`,
  )
  params.set('includeItemsFromAllDrives', 'true')
  params.set('includeRemoved', 'true')
  params.set('includeCorpusRemovals', 'true')
  params.set('pageSize', '100')
  const seen = new Set<string>()
  const changes: StorageChange[] = []
  while (token && !seen.has(token) && seen.size < MAX_CHANGE_PAGES) {
    seen.add(token)
    params.set('pageToken', token)
    const page = changePage.safeParse(await readPage(params))
    if (!page.success) return null
    const { changes: entries, nextPageToken, newStartPageToken } = page.data
    if (changes.length + entries.length > MAX_CHANGES || (nextPageToken && newStartPageToken)) return null
    for (const { fileId: id, removed, file } of entries) {
      if (id === scope.rootId || (file && file.id !== id)) return null
      if (removed || file?.trashed) {
        changes.push({ id, removed: true })
        continue
      }
      if (file?.parents?.length !== 1) return null
      const folder = file.mimeType === FOLDER_MIME_TYPE
      changes.push({
        id,
        removed: false,
        parentId: file.parents[0],
        name: file.name,
        folder,
        ...(!folder && { file: storedFile(file, '') }),
      })
    }
    if (newStartPageToken) {
      if (changes.length && newStartPageToken === start) return null
      return { checkpoint: JSON.stringify({ ...scope, pageToken: newStartPageToken }), changes }
    }
    token = nextPageToken ?? null
  }
  return null
}
