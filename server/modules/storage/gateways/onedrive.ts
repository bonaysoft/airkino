import type { DownloadUploadPartGrant, StorageScanFileMedia } from '@shared/types/storage'
import { z } from 'zod'
import type { StorageConfig, StorageFolder, StorageGateway } from '../ports'
import { joinPath, listingFetch, trimPath, walkFolders } from './folder-walk'

const DEFAULT_GRAPH_ENDPOINT = 'https://graph.microsoft.com'
const DEFAULT_TENANT_ID = 'common'
const GRAPH_SCOPES = 'https://graph.microsoft.com/Files.ReadWrite offline_access'

const graphItem = z
  .object({
    id: z.string().regex(/\S/u),
    name: z
      .string()
      .regex(/\S/u)
      .refine((name) => !name.includes('/') && name !== '.' && name !== '..'),
    size: z.number().int().nonnegative().nullish(),
    folder: z.object({}).nullish(),
    file: z.object({}).nullish(),
    video: z
      .object({
        width: z.number().nullish(),
        height: z.number().nullish(),
        duration: z.number().nullish(),
        fourCC: z.string().nullish(),
        audioFormat: z.string().nullish(),
        audioChannels: z.number().nullish(),
      })
      .nullish(),
    eTag: z.string().nullish(),
    cTag: z.string().nullish(),
  })
  .refine((item) => Boolean(item.folder) !== Boolean(item.file))
const graphListing = z.object({ value: z.array(graphItem), '@odata.nextLink': z.unknown().optional() })

export class OneDriveStorageError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    options?: ErrorOptions,
  ) {
    super(message, options)
    this.name = 'OneDriveStorageError'
  }
}

export function createOneDriveStorageGateway(
  fetchImpl: typeof fetch = (input, init) => globalThis.fetch(input, init),
  now: () => Date = () => new Date(),
): StorageGateway {
  return {
    uploadMode: 'content_range',
    async probe(config) {
      const accessToken = await exchangeRefreshToken(fetchImpl, config)
      const base = graphBaseUrl(config)
      const drivePath = resolveDrivePath(config.bucket)
      const response = await fetchImpl(`${base}/v1.0/${drivePath}?$select=id,driveType`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${accessToken}` },
      })
      if (!response.ok) {
        throw new OneDriveStorageError(`OneDrive probe failed with HTTP ${response.status}.`, response.status)
      }
    },

    async readQuota(config) {
      const accessToken = await exchangeRefreshToken(fetchImpl, config)
      const drive = await graphJson<{ quota?: { total?: number; used?: number } }>(
        fetchImpl,
        accessToken,
        `${graphBaseUrl(config)}/v1.0/${resolveDrivePath(config.bucket)}?$select=quota`,
        'OneDrive quota',
      )
      if (!drive.quota?.total) return null
      return { totalBytes: drive.quota.total, usedBytes: drive.quota.used ?? 0 }
    },

    async createMultipartUpload(config, input) {
      const accessToken = await exchangeRefreshToken(fetchImpl, config)
      const base = graphBaseUrl(config)
      const drivePath = resolveDrivePath(config.bucket)
      const encodedPath = encodeGraphItemPath(input.objectKey)
      const response = await fetchImpl(`${base}/v1.0/${drivePath}/root:/${encodedPath}:/createUploadSession`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          item: {
            '@microsoft.graph.conflictBehavior': 'replace',
            name: input.fileName,
          },
        }),
      })
      if (!response.ok) {
        throw new OneDriveStorageError(
          `OneDrive createUploadSession failed with HTTP ${response.status}.`,
          response.status,
        )
      }
      const payload = (await response.json()) as { uploadUrl?: unknown; expirationDateTime?: unknown }
      if (typeof payload.uploadUrl !== 'string' || !payload.uploadUrl.trim()) {
        throw new OneDriveStorageError('OneDrive createUploadSession response did not include uploadUrl.')
      }
      const expiresAt =
        typeof payload.expirationDateTime === 'string' && !Number.isNaN(Date.parse(payload.expirationDateTime))
          ? Date.parse(payload.expirationDateTime)
          : undefined
      return {
        providerUploadId: payload.uploadUrl.trim(),
        ...(expiresAt ? { expiresAt } : {}),
      }
    },

    async presignUploadPart(_config, input): Promise<DownloadUploadPartGrant> {
      const issuedAt = now()
      const expiresIn = Math.max(60, Math.min(3600, Math.trunc(input.expiresInSeconds)))
      const { start, end, length } = byteRangeForPart(input.partNumber, input.partSizeBytes, input.totalBytes)
      return {
        partNumber: input.partNumber,
        url: input.providerUploadId,
        method: 'PUT',
        expiresAt: issuedAt.getTime() + expiresIn * 1000,
        headers: {
          'Content-Range': `bytes ${start}-${end}/${input.totalBytes}`,
        },
        offset: start,
        length,
      }
    },

    async completeMultipartUpload(_config, input) {
      const sorted = [...input.parts].sort((a, b) => a.partNumber - b.partNumber)
      const last = sorted.at(-1)
      return { etag: last?.etag ?? null }
    },

    async abortMultipartUpload(_config, input) {
      const response = await fetchImpl(input.providerUploadId, { method: 'DELETE' })
      if (!response.ok && response.status !== 404 && response.status !== 410) {
        throw new OneDriveStorageError(
          `OneDrive abort upload session failed with HTTP ${response.status}.`,
          response.status,
        )
      }
    },

    async createDownloadLink(config, input) {
      const accessToken = await exchangeRefreshToken(fetchImpl, config)
      const drive = `${graphBaseUrl(config)}/v1.0/${resolveDrivePath(config.bucket)}`
      const payload = await graphJson<{ '@microsoft.graph.downloadUrl'?: string }>(
        fetchImpl,
        accessToken,
        `${drive}/root:/${encodeGraphItemPath(input.objectKey)}?$select=id,@microsoft.graph.downloadUrl`,
        'OneDrive get item',
      )
      const url = payload['@microsoft.graph.downloadUrl']
      if (!url) throw new OneDriveStorageError('OneDrive item response did not include a download URL.')
      return url
    },

    async listFiles(config, input) {
      const fetchPage = listingFetch(fetchImpl)
      const accessToken = await exchangeRefreshToken(fetchPage, config)
      const drive = `${graphBaseUrl(config)}/v1.0/${resolveDrivePath(config.bucket)}`
      return walkFolders(
        trimPath(input.path),
        input.cursor,
        async (folder, page) => {
          const children = folder ? `root:/${encodeGraphItemPath(folder)}:/children` : 'root/children'
          const url =
            graphPage(page, drive) ?? `${drive}/${children}?$select=id,name,size,folder,file,video,eTag,cTag&$top=100`
          const payload = graphListing.safeParse(await graphJson(fetchPage, accessToken, url, 'OneDrive list children'))
          if (!payload.success) throw new OneDriveStorageError('OneDrive returned an invalid file listing.')
          const items = payload.data.value
          return {
            files: items
              .filter((item) => !item.folder)
              .map((item) => ({
                key: joinPath(folder, item.name),
                name: item.name,
                sizeBytes: item.size ?? 0,
                ...graphRevision(item),
                ...(item.video ? { media: graphMedia(item.video) } : {}),
              })),
            folders: items.filter((item) => item.folder).map((item) => joinPath(folder, item.name)),
            next: graphPage(payload.data['@odata.nextLink'], drive),
          }
        },
        now,
      )
    },

    async listFolders(config, input) {
      const accessToken = await exchangeRefreshToken(fetchImpl, config)
      const drive = `${graphBaseUrl(config)}/v1.0/${resolveDrivePath(config.bucket)}`
      const parent = trimPath(input.parent)
      const first = `${drive}/${parent ? `root:/${encodeGraphItemPath(parent)}:/children` : 'root/children'}?$select=id,name,folder&$top=200`
      const folders: StorageFolder[] = []
      let url: string | null = first
      while (url) {
        const payload: { value?: Array<{ name: string; folder?: unknown }>; '@odata.nextLink'?: string } =
          await graphJson(fetchImpl, accessToken, url, 'OneDrive list folders')
        for (const item of payload.value ?? []) {
          if (item.folder) folders.push({ name: item.name, locator: joinPath(parent, item.name) })
        }
        const next = graphPage(payload['@odata.nextLink'], drive)
        if (next === url) throw new OneDriveStorageError('OneDrive returned a repeated pagination URL.')
        url = next
      }
      return folders
    },

    async locateUpload(config, objectKey) {
      const accessToken = await exchangeRefreshToken(fetchImpl, config)
      const drive = `${graphBaseUrl(config)}/v1.0/${resolveDrivePath(config.bucket)}`
      const response = await fetchImpl(`${drive}/root:/${encodeGraphItemPath(objectKey)}?$select=id`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      })
      if (response.status === 404) return null
      if (!response.ok) {
        throw new OneDriveStorageError(`OneDrive get item failed with HTTP ${response.status}.`, response.status)
      }
      return objectKey
    },
  }
}

function graphPage(page: unknown, drive: string): string | null {
  if (page == null) return null
  if (typeof page === 'string' && z.url().safeParse(page).success) {
    const url = new URL(page)
    const base = new URL(drive)
    if (url.protocol === base.protocol && url.origin === base.origin && !url.username && !url.password && !url.hash)
      return page
  }
  throw new OneDriveStorageError('OneDrive returned an invalid pagination URL.')
}

async function graphJson<T>(fetchImpl: typeof fetch, accessToken: string, url: string, operation: string): Promise<T> {
  const response = await fetchImpl(url, { headers: { Authorization: `Bearer ${accessToken}` } })
  if (!response.ok) {
    throw new OneDriveStorageError(`${operation} failed with HTTP ${response.status}.`, response.status)
  }
  try {
    return (await response.json()) as T
  } catch (cause) {
    throw new OneDriveStorageError(`${operation} returned invalid JSON.`, response.status, { cause })
  }
}

export const oneDriveStorageGateway: StorageGateway = createOneDriveStorageGateway()

async function exchangeRefreshToken(fetchImpl: typeof fetch, config: StorageConfig): Promise<string> {
  const clientId = config.credentials.clientId?.trim()
  const refreshToken = config.credentials.refreshToken?.trim()
  if (!clientId || !refreshToken) {
    throw new OneDriveStorageError('OneDrive credentials require clientId and refreshToken.')
  }
  const tenantId = config.credentials.tenantId?.trim() || DEFAULT_TENANT_ID
  const tokenEndpoint =
    config.credentials.tokenEndpoint?.trim() ||
    `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`
  const form = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: clientId,
    refresh_token: refreshToken,
    scope: GRAPH_SCOPES,
  })
  if (config.credentials.clientSecret?.trim()) {
    form.set('client_secret', config.credentials.clientSecret.trim())
  }
  const response = await fetchImpl(tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  })
  if (!response.ok) {
    throw new OneDriveStorageError(
      `Microsoft Graph OAuth token exchange failed with HTTP ${response.status}.`,
      response.status,
    )
  }
  const payload = (await response.json()) as { access_token?: unknown }
  if (typeof payload.access_token !== 'string' || !payload.access_token.trim()) {
    throw new OneDriveStorageError('Microsoft Graph OAuth token response did not include access_token.')
  }
  return payload.access_token.trim()
}

function graphBaseUrl(config: StorageConfig): string {
  return (config.endpoint || DEFAULT_GRAPH_ENDPOINT).trim().replace(/\/+$/u, '')
}

function resolveDrivePath(bucket: string): string {
  const trimmed = bucket.trim().replace(/^\/+|\/+$/gu, '')
  if (!trimmed || trimmed === 'me/drive' || trimmed === 'default') return 'me/drive'
  if (trimmed.startsWith('drives/') || trimmed.startsWith('users/') || trimmed.startsWith('sites/')) {
    return trimmed
  }
  return `drives/${encodeURIComponent(trimmed)}`
}

function encodeGraphItemPath(objectKey: string): string {
  return objectKey
    .replace(/^\/+|\/+$/gu, '')
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/')
}

function byteRangeForPart(
  partNumber: number,
  partSizeBytes: number,
  totalBytes: number,
): { start: number; end: number; length: number } {
  const start = (partNumber - 1) * partSizeBytes
  const end = Math.min(partNumber * partSizeBytes, totalBytes) - 1
  if (start < 0 || end < start) {
    throw new OneDriveStorageError(`Part ${partNumber} is outside totalBytes (${totalBytes}).`)
  }
  return { start, end, length: end - start + 1 }
}

function graphRevision(item: z.infer<typeof graphItem>) {
  const tag = item.eTag?.trim() ? item.eTag : item.cTag
  if (!tag?.trim()) return {}
  const field = tag !== item.eTag ? 'cTag' : 'eTag'
  return { revision: JSON.stringify(['onedrive', item.id, field, tag]) }
}

function graphMedia(video: NonNullable<z.infer<typeof graphItem>['video']>): StorageScanFileMedia {
  return {
    width: video.width || null,
    height: video.height || null,
    durationSeconds: video.duration ? Math.round(video.duration / 1000) : null,
    videoCodec: video.fourCC?.trim() || null,
    audioCodec: video.audioFormat?.trim() || null,
    audioChannels: video.audioChannels || null,
  }
}
