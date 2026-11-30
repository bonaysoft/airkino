import type { StorageConfig, StorageGateway } from '@server/usecases/ports'
import type { DownloadUploadPartGrant } from '@shared/types'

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

    async createMultipartUpload(config, input) {
      const accessToken = await exchangeRefreshToken(fetchImpl, config)
      const base = apiBaseUrl(config)
      const folderId = targetFolderId(config)
      const metadata: Record<string, unknown> = {
        name: input.fileName,
        ...(folderId && folderId !== 'root' ? { parents: [folderId] } : {}),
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
  }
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
