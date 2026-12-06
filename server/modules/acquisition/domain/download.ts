// A download: what it fetches, where it runs and how far it has got (ADR 0014).
import { generateUuidV7 } from '@server/kernel/domain/uuidv7'
import type { DownloadStatus } from '@shared/downloads'
import type { CreateDownloadInput } from '@shared/types/acquisition'
import type { HostedQueueReason } from '@shared/types/platform'

export interface DownloadSpec {
  sourceType: CreateDownloadInput['sourceType']
  uri: string
  title?: string
  category?: string
  targetSubdirectory?: string
  tags?: string[]
  targetFolder?: string
  /** A download started to stream a file: its node fetches that file's beginning first. */
  stream?: { fileIdx: number }
}

export interface DownloadRecord {
  id: string
  userId: string
  idempotencyKey: string
  requestHash: string
  resourceRef: string
  resourceKind: 'release' | 'music_track'
  resourceKey: string
  downloaderId: string
  storageId: string | null
  infoHash: string | null
  spec: DownloadSpec
  status: DownloadStatus
  stage: 'downloading' | 'uploading' | null
  downloadedBytes: number
  storageUploadedBytes: number
  totalBytes: number | null
  downloadBps: number
  storageUploadBps: number
  resultObjectId: string | null
  resultName: string | null
  resultTargetFolder: string | null
  error: string | null
  suspensionCreatedAt: string | null
  cancellationCreatedAt: string | null
  /** The node that claimed the download and runs it; null until one does (ADR 0014). */
  downloaderNodeId: string | null
  /** Why a hosted download waits in the cloud's queue, while its status is `queued`. */
  queueReason: HostedQueueReason | null
  /** Started without naming a downloader: the routing order chose it, and may move it while it waits in the cloud's queue. */
  isAutoRouted: boolean
  /** The request it fetches for; a retry fetches for the same one. Acquisition does not follow it. */
  requestId: string | null
  /** The member it fetches for, the requester of its request, as the requests passed it; null without one. */
  forUserId: string | null
  /** The indexer its release was found on, when automatic fulfilment chose it. */
  indexerId: string | null
  createdAt: string
  updatedAt: string
  completedAt: string | null
}

/** What a new download is: everything else starts empty, and it starts `submitting`. */
export type NewDownloadInput = Pick<
  DownloadRecord,
  | 'userId'
  | 'idempotencyKey'
  | 'requestHash'
  | 'resourceRef'
  | 'resourceKind'
  | 'resourceKey'
  | 'downloaderId'
  | 'storageId'
  | 'infoHash'
  | 'spec'
  | 'isAutoRouted'
> &
  Partial<Pick<DownloadRecord, 'requestId' | 'forUserId' | 'indexerId'>> & { id?: string }

/** A download about to be submitted, with no progress, result or node yet. */
export function newDownloadRecord(input: NewDownloadInput, now = new Date()): DownloadRecord {
  const at = now.toISOString()
  return {
    ...input,
    id: input.id ?? generateUuidV7(now.getTime()),
    requestId: input.requestId ?? null,
    forUserId: input.forUserId ?? null,
    indexerId: input.indexerId ?? null,
    status: 'submitting',
    stage: null,
    downloadedBytes: 0,
    storageUploadedBytes: 0,
    totalBytes: null,
    downloadBps: 0,
    storageUploadBps: 0,
    resultObjectId: null,
    resultName: null,
    resultTargetFolder: null,
    error: null,
    suspensionCreatedAt: null,
    cancellationCreatedAt: null,
    downloaderNodeId: null,
    queueReason: null,
    createdAt: at,
    updatedAt: at,
    completedAt: null,
  }
}
