import { ZpanClient, type ZpanUploadPartGrant } from '@server/adapters/gateways/zpan-client'
import type { StorageConfig, StorageGateway } from '@server/usecases/ports'
import type { DownloadUploadPartGrant } from '@shared/types'

const DEFAULT_GRANT_TTL_MS = 15 * 60 * 1000

export class ZpanStorageError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'ZpanStorageError'
  }
}

interface ZpanProviderUploadRef {
  objectId: string
  sessionId: string | null
  instant?: boolean
}

export function createZpanStorageGateway(
  fetchImpl: typeof fetch = (input, init) => globalThis.fetch(input, init),
  now: () => Date = () => new Date(),
): StorageGateway {
  const clientFor = (config: StorageConfig) => {
    const apiKey = config.credentials.apiKey?.trim()
    if (!apiKey) {
      throw new ZpanStorageError('ZPan storage credentials require apiKey.')
    }
    return new ZpanClient(config.endpoint, apiKey, fetchImpl)
  }

  return {
    async probe(config) {
      await clientFor(config).probeStorage()
    },

    async createMultipartUpload(config, input) {
      const client = clientFor(config)
      const parent = normalizeParent(config.prefix)
      const created = await client.createObjectUpload({
        name: input.fileName,
        size: input.totalBytes,
        type: input.contentType ?? undefined,
        parent,
        onConflict: 'replace',
      })

      // Instant upload (秒传): ZPan finalized the object immediately without an upload session.
      if (!created.upload) {
        return {
          providerUploadId: encodeUploadRef({ objectId: created.id, sessionId: null, instant: true }),
          partCount: 1,
          instant: true,
          resultEtag: created.etag ?? created.id,
        }
      }

      const initialParts = created.upload.parts.map((part) =>
        toPartGrant(part, created.upload?.requiredHeaders ?? {}, now()),
      )
      return {
        providerUploadId: encodeUploadRef({
          objectId: created.id,
          sessionId: created.upload.sessionId,
          instant: false,
        }),
        partSizeBytes: created.upload.partSize,
        partCount: created.upload.partCount,
        initialParts,
        expiresAt: parseTimestampMs(created.upload.expiresAt, now().getTime() + 24 * 60 * 60 * 1000),
      }
    },

    async presignUploadPart(config, input): Promise<DownloadUploadPartGrant> {
      const grants = await presignParts(clientFor(config), input.providerUploadId, [input.partNumber], now())
      const match = grants.find((grant) => grant.partNumber === input.partNumber)
      if (!match) {
        throw new ZpanStorageError(`ZPan did not return a presigned grant for part ${input.partNumber}.`)
      }
      return match
    },

    async presignUploadParts(config, input): Promise<DownloadUploadPartGrant[]> {
      return presignParts(clientFor(config), input.providerUploadId, input.partNumbers, now())
    },

    async completeMultipartUpload(config, input) {
      const ref = decodeUploadRef(input.providerUploadId)
      if (ref.instant || !ref.sessionId) {
        return { etag: ref.objectId }
      }
      const completed = await clientFor(config).completeObjectUpload(ref.objectId, ref.sessionId, input.parts)
      return { etag: completed.etag ?? completed.id }
    },

    async abortMultipartUpload(config, input) {
      const ref = decodeUploadRef(input.providerUploadId)
      if (ref.instant || !ref.sessionId) return
      await clientFor(config).abortObjectUpload(ref.objectId, ref.sessionId)
    },
  }
}

export const zpanStorageGateway: StorageGateway = createZpanStorageGateway()

async function presignParts(
  client: ZpanClient,
  providerUploadId: string,
  partNumbers: number[],
  now: Date,
): Promise<DownloadUploadPartGrant[]> {
  const ref = decodeUploadRef(providerUploadId)
  if (ref.instant || !ref.sessionId) return []
  const result = await client.presignObjectUploadParts(ref.objectId, ref.sessionId, partNumbers)
  return result.parts.map((part) => toPartGrant(part, result.requiredHeaders, now))
}

function toPartGrant(
  part: ZpanUploadPartGrant,
  requiredHeaders: Record<string, string>,
  now: Date,
): DownloadUploadPartGrant {
  const mergedHeaders = { ...requiredHeaders, ...part.headers }
  return {
    partNumber: part.partNumber,
    url: part.url,
    method: 'PUT',
    expiresAt: parseTimestampMs(part.expiresAt, now.getTime() + DEFAULT_GRANT_TTL_MS),
    ...(Object.keys(mergedHeaders).length > 0 ? { headers: mergedHeaders } : {}),
    offset: part.offset,
    length: part.length,
  }
}

function parseTimestampMs(raw: string, fallbackMs: number): number {
  const parsed = Date.parse(raw)
  return Number.isNaN(parsed) ? fallbackMs : parsed
}

function normalizeParent(prefix: string | null): string {
  if (!prefix) return ''
  return prefix.trim().replace(/^\/+|\/+$/gu, '')
}

function encodeUploadRef(ref: ZpanProviderUploadRef): string {
  return JSON.stringify(ref)
}

function decodeUploadRef(raw: string): ZpanProviderUploadRef {
  try {
    const parsed = JSON.parse(raw) as Partial<ZpanProviderUploadRef>
    if (typeof parsed.objectId === 'string' && parsed.objectId) {
      return {
        objectId: parsed.objectId,
        sessionId: typeof parsed.sessionId === 'string' ? parsed.sessionId : null,
        instant: parsed.instant === true,
      }
    }
  } catch {
    // Fall through to error.
  }
  throw new ZpanStorageError('Invalid ZPan upload session reference.')
}
