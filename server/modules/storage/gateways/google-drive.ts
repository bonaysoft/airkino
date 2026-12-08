import type { DownloadUploadPartGrant, StorageScanFileMedia } from '@shared/types/storage'
import type { StorageConfig, StorageFolder, StorageGateway } from '../ports'
import { baseName, joinPath, trimPath, walkFolders } from './folder-walk'

const DEFAULT_API_ENDPOINT = 'https://www.googleapis.com'
const DEFAULT_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token'
const FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder'

export class GoogleDriveStorageError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    options?: ErrorOptions,
  ) {
    super(message, options)
    this.name = 'GoogleDriveStorageError'
  }
}

export function createGoogleDriveStorageGateway(
  fetchImpl: typeof fetch = (input, init) => globalThis.fetch(input, init),
  now: () => Date = () => new Date(),
): StorageGateway {
  return {
    uploadMode: 'content_range',
    async probe(config) {
      const accessToken = await exchangeRefreshToken(fetchImpl, config)
      const base = apiBaseUrl(config)
      const aboutResponse = await fetchImpl(`${base}/drive/v3/about?fields=user,storageQuota`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${accessToken}` },
      })
      if (!aboutResponse.ok) {
        throw new GoogleDriveStorageError(
          `Google Drive probe failed with HTTP ${aboutResponse.status}.`,
          aboutResponse.status,
        )
      }

      const folderId = targetFolderId(config)
      if (folderId && folderId !== 'root') {
        const folderResponse = await fetchImpl(
          `${base}/drive/v3/files/${encodeURIComponent(folderId)}?fields=id,mimeType,trashed&supportsAllDrives=true`,
          {
            method: 'GET',
            headers: { Authorization: `Bearer ${accessToken}` },
          },
        )
        if (!folderResponse.ok) {
          throw new GoogleDriveStorageError(
            `Google Drive folder probe failed with HTTP ${folderResponse.status}.`,
            folderResponse.status,
          )
        }
        const folder = (await folderResponse.json()) as { mimeType?: string; trashed?: boolean }
        if (folder.trashed) {
          throw new GoogleDriveStorageError('Google Drive target folder is in trash.')
        }
        if (folder.mimeType && folder.mimeType !== FOLDER_MIME_TYPE) {
          throw new GoogleDriveStorageError('Google Drive target is not a folder.')
        }
      }
    },

    async readQuota(config) {
      const accessToken = await exchangeRefreshToken(fetchImpl, config)
      const response = await fetchImpl(`${apiBaseUrl(config)}/drive/v3/about?fields=storageQuota`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${accessToken}` },
      })
      if (!response.ok) {
        throw new GoogleDriveStorageError(`Google Drive quota failed with HTTP ${response.status}.`, response.status)
      }
      const { storageQuota } = (await response.json()) as { storageQuota?: { limit?: string; usage?: string } }
      if (!storageQuota?.limit) return null
      return { totalBytes: Number(storageQuota.limit), usedBytes: Number(storageQuota.usage ?? 0) }
    },

    async createMultipartUpload(config, input) {
      const accessToken = await exchangeRefreshToken(fetchImpl, config)
      const base = apiBaseUrl(config)
      const key = trimPath(input.objectKey)
      const name = baseName(key)
      const folder = await new DriveFiles(fetchImpl, base, accessToken).ensureFolder(
        targetFolderId(config),
        parentPath(key, name),
      )
      const metadata: Record<string, unknown> = {
        name,
        ...(folder.id !== 'root' ? { parents: [folder.id] } : {}),
      }

      const response = await fetchImpl(`${base}/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': input.contentType || 'application/octet-stream',
          'X-Upload-Content-Length': String(input.totalBytes),
        },
        body: JSON.stringify(metadata),
      })
      if (!response.ok) {
        throw new GoogleDriveStorageError(
          `Google Drive initiate resumable upload failed with HTTP ${response.status}.`,
          response.status,
        )
      }
      const locationUri = response.headers.get('Location')?.trim()
      if (!locationUri) {
        throw new GoogleDriveStorageError('Google Drive resumable upload response did not include a Location URI.')
      }
      return { providerUploadId: locationUri }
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
        throw new GoogleDriveStorageError(
          `Google Drive abort resumable upload failed with HTTP ${response.status}.`,
          response.status,
        )
      }
    },

    async listFiles(config, input) {
      const accessToken = await exchangeRefreshToken(fetchImpl, config)
      const drive = new DriveFiles(fetchImpl, apiBaseUrl(config), accessToken)
      const root = input.cursor
        ? { id: '', path: '' }
        : await drive.resolveFolder(targetFolderId(config), trimPath(input.path))
      return walkFolders(root, input.cursor, async (folder, page) => {
        const result = await drive.list(`'${folder.id}' in parents and trashed = false`, page)
        return {
          files: result.files
            .filter((file) => file.mimeType !== FOLDER_MIME_TYPE)
            .map((file) => ({
              key: joinPath(folder.path, file.name),
              name: file.name,
              sizeBytes: Number(file.size ?? 0),
              ...driveMedia(file),
            })),
          folders: result.files
            .filter((file) => file.mimeType === FOLDER_MIME_TYPE)
            .map((file) => ({ id: file.id, path: joinPath(folder.path, file.name) })),
          next: result.nextPageToken,
        }
      })
    },

    async listFolders(config, input) {
      const accessToken = await exchangeRefreshToken(fetchImpl, config)
      const drive = new DriveFiles(fetchImpl, apiBaseUrl(config), accessToken)
      const parent = input.parent.trim() || 'root'
      const folders: StorageFolder[] = []
      let page: string | null = null
      do {
        const result = await drive.list(
          `'${escapeQueryValue(parent)}' in parents and mimeType = '${FOLDER_MIME_TYPE}' and trashed = false`,
          page,
        )
        for (const file of result.files) {
          if (file.mimeType === FOLDER_MIME_TYPE) folders.push({ name: file.name, locator: file.id })
        }
        page = result.nextPageToken
      } while (page)
      return folders
    },

    async createDownloadRequest(config, input) {
      const accessToken = await exchangeRefreshToken(fetchImpl, config)
      const base = apiBaseUrl(config)
      const drive = new DriveFiles(fetchImpl, base, accessToken)
      const key = trimPath(input.objectKey)
      const name = baseName(key)
      const folder = await drive.resolveFolder(targetFolderId(config), parentPath(key, name))
      const result = await drive.list(
        `name = '${escapeQueryValue(name)}' and '${folder.id}' in parents and mimeType != '${FOLDER_MIME_TYPE}' and trashed = false`,
        null,
      )
      const file = result.files[0]
      if (!file) throw new GoogleDriveStorageError(`Google Drive file not found: ${key}`, 404)
      return {
        url: `${base}/drive/v3/files/${encodeURIComponent(file.id)}?alt=media&supportsAllDrives=true`,
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    },

    async locateUpload(config, objectKey) {
      const accessToken = await exchangeRefreshToken(fetchImpl, config)
      const drive = new DriveFiles(fetchImpl, apiBaseUrl(config), accessToken)
      const key = trimPath(objectKey)
      const name = baseName(key)
      const folder = await drive
        .resolveFolder(targetFolderId(config), parentPath(key, name))
        .catch((error: unknown) => {
          if (error instanceof GoogleDriveStorageError && error.status === 404) return null
          throw error
        })
      return folder && (await drive.findFile(folder.id, name)) ? key : null
    },
  }
}

interface DriveFile {
  id: string
  name: string
  mimeType: string
  size?: string
  videoMediaMetadata?: { width?: number; height?: number; durationMillis?: string }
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

class DriveFiles {
  constructor(
    private readonly fetchImpl: typeof fetch,
    private readonly base: string,
    private readonly accessToken: string,
  ) {}

  async list(query: string, pageToken: string | null) {
    const params = new URLSearchParams({
      q: query,
      fields: 'nextPageToken,files(id,name,mimeType,size,videoMediaMetadata)',
      pageSize: '200',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
    })
    if (pageToken) params.set('pageToken', pageToken)
    const response = await this.fetchImpl(`${this.base}/drive/v3/files?${params}`, {
      headers: { Authorization: `Bearer ${this.accessToken}` },
    })
    if (!response.ok) {
      throw new GoogleDriveStorageError(`Google Drive list files failed with HTTP ${response.status}.`, response.status)
    }
    const payload = (await response.json()) as { files?: DriveFile[]; nextPageToken?: string }
    return { files: payload.files ?? [], nextPageToken: payload.nextPageToken ?? null }
  }

  async findFile(folderId: string, name: string): Promise<DriveFile | null> {
    const result = await this.list(
      `name = '${escapeQueryValue(name)}' and '${folderId}' in parents and mimeType != '${FOLDER_MIME_TYPE}' and trashed = false`,
      null,
    )
    return result.files[0] ?? null
  }

  async ensureFolder(rootId: string, path: string): Promise<{ id: string }> {
    let id = rootId
    for (const name of path ? path.split('/') : []) {
      const result = await this.list(
        `name = '${escapeQueryValue(name)}' and '${id}' in parents and mimeType = '${FOLDER_MIME_TYPE}' and trashed = false`,
        null,
      )
      id = result.files[0]?.id ?? (await this.createFolder(id, name))
    }
    return { id }
  }

  private async createFolder(parentId: string, name: string): Promise<string> {
    const response = await this.fetchImpl(`${this.base}/drive/v3/files?fields=id&supportsAllDrives=true`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.accessToken}`, 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({ name, mimeType: FOLDER_MIME_TYPE, parents: [parentId] }),
    })
    if (!response.ok) {
      throw new GoogleDriveStorageError(
        `Google Drive create folder failed with HTTP ${response.status}.`,
        response.status,
      )
    }
    const payload = (await response.json()) as { id?: string }
    if (!payload.id) throw new GoogleDriveStorageError('Google Drive create folder response did not include an id.')
    return payload.id
  }

  async resolveFolder(rootId: string, path: string): Promise<{ id: string; path: string }> {
    let id = rootId
    for (const name of path ? path.split('/') : []) {
      const result = await this.list(
        `name = '${escapeQueryValue(name)}' and '${id}' in parents and mimeType = '${FOLDER_MIME_TYPE}' and trashed = false`,
        null,
      )
      const folder = result.files[0]
      if (!folder) throw new GoogleDriveStorageError(`Google Drive folder not found: ${path}`, 404)
      id = folder.id
    }
    return { id, path }
  }
}

function parentPath(key: string, name: string): string {
  return key.slice(0, Math.max(0, key.length - name.length - 1))
}

function escapeQueryValue(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")
}

export const googleDriveStorageGateway: StorageGateway = createGoogleDriveStorageGateway()

async function exchangeRefreshToken(fetchImpl: typeof fetch, config: StorageConfig): Promise<string> {
  const clientId = config.credentials.clientId?.trim()
  const clientSecret = config.credentials.clientSecret?.trim()
  const refreshToken = config.credentials.refreshToken?.trim()
  if (!clientId || !clientSecret || !refreshToken) {
    throw new GoogleDriveStorageError('Google Drive credentials require clientId, clientSecret, and refreshToken.')
  }
  const tokenEndpoint = config.credentials.tokenEndpoint?.trim() || DEFAULT_TOKEN_ENDPOINT
  const form = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
  })
  const response = await fetchImpl(tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  })
  if (!response.ok) {
    throw new GoogleDriveStorageError(
      `Google OAuth token exchange failed with HTTP ${response.status}.`,
      response.status,
    )
  }
  const payload = (await response.json()) as { access_token?: unknown }
  if (typeof payload.access_token !== 'string' || !payload.access_token.trim()) {
    throw new GoogleDriveStorageError('Google OAuth token response did not include access_token.')
  }
  return payload.access_token.trim()
}

function apiBaseUrl(config: StorageConfig): string {
  return (config.endpoint || DEFAULT_API_ENDPOINT).trim().replace(/\/+$/u, '')
}

function targetFolderId(config: StorageConfig): string {
  return config.bucket.trim() || 'root'
}

function byteRangeForPart(
  partNumber: number,
  partSizeBytes: number,
  totalBytes: number,
): { start: number; end: number; length: number } {
  const start = (partNumber - 1) * partSizeBytes
  const end = Math.min(partNumber * partSizeBytes, totalBytes) - 1
  if (start < 0 || end < start) {
    throw new GoogleDriveStorageError(`Part ${partNumber} is outside totalBytes (${totalBytes}).`)
  }
  return { start, end, length: end - start + 1 }
}
