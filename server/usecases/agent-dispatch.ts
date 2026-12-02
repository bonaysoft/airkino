import { readConfig } from '@server/config'
import type { Env } from '@server/env'
import { issueDownloadUploadToken } from '@server/security/download-upload-token'
import type { Deps } from './deps'
import type { DownloadRecord } from './ports'
import { ResourceConflictError, ResourceUpstreamError } from './resource-errors'

/** Sends the download to its downloader's hub as a task.assign with a task-scoped upload token. */
export async function dispatchToHub(
  deps: Deps,
  env: Env,
  record: DownloadRecord,
  stream?: { fileIdx: number },
): Promise<void> {
  if (!deps.downloaderHub) throw new ResourceUpstreamError('Downloader hub is not configured.')
  if (!record.storageId) throw new ResourceConflictError('An enabled storage is required for airkino_agent downloads.')
  const config = readConfig(env)
  const uploadToken = await issueDownloadUploadToken(env.downloadResourceRefSecret, {
    downloadId: record.id,
    storageId: record.storageId,
    downloaderId: record.downloaderId,
    userId: record.userId,
  })
  await deps.downloaderHub.assignTask(record.downloaderId, {
    type: 'task.assign',
    downloadId: record.id,
    storageId: record.storageId,
    uploadToken,
    manifestUrl: `${config.resourceUrl}/downloads/${record.id}/manifest`,
    uploadBaseUrl: `${config.resourceUrl}/downloads/${record.id}/uploads`,
    resource: {
      sourceType: record.spec.sourceType,
      uri: record.spec.uri,
      title: record.spec.title,
    },
    ...(stream ? { stream } : {}),
    issuedAt: Date.now(),
  })
}
