import { patchStringMap } from '@server/domain/connection-patch'
import { generateUuidV7 } from '@server/domain/uuidv7'
import type {
  ConnectionPatch,
  CreateDownloadInput,
  CreateDownloadResult,
  DownloaderChoice,
  DownloaderDetails,
  DownloaderHealth,
  DownloaderInput,
  DownloaderJoinCode,
  DownloaderJoinInput,
  DownloaderJoinResult,
  DownloaderSummary,
  DownloaderTokenCreated,
} from '@shared/types'
import type { Deps } from './deps'
import { hashSecret } from './identity'
import {
  type DownloaderRecord,
  DownloadSubmissionRejectedError,
  InvalidNodeProofError,
  type NodeProof,
  type ResolvedDownloadSource,
  StaleWriteError,
} from './ports'
import { ResourceNotFoundError } from './resource-errors'

export async function listDownloaders(deps: Deps): Promise<DownloaderSummary[]> {
  const records = await deps.downloadersRepo.list()
  return records.map((record) => toSummary(deps, record))
}

/** The enabled downloaders every user may choose from when submitting a download. */
export async function listDownloaderChoices(deps: Deps): Promise<DownloaderChoice[]> {
  const records = await deps.downloadersRepo.listEnabled()
  return records.map((record) => toChoice(deps, record))
}

export async function getDownloader(deps: Deps, id: string): Promise<DownloaderDetails | null> {
  const record = await deps.downloadersRepo.get(id)
  return record ? toDetails(deps, record) : null
}

export async function getDownloaderChoice(deps: Deps, id: string): Promise<DownloaderChoice | null> {
  const record = await deps.downloadersRepo.getEnabled(id)
  return record ? toChoice(deps, record) : null
}

export async function createDownloader(deps: Deps, input: DownloaderInput): Promise<DownloaderSummary> {
  return toSummary(deps, await deps.downloadersRepo.create(input))
}

export async function updateDownloader(
  deps: Deps,
  id: string,
  input: ConnectionPatch<DownloaderInput>,
): Promise<DownloaderSummary | null> {
  const current = await deps.downloadersRepo.get(id)
  if (!current) return null
  const merged: DownloaderInput = {
    description: input.description === null ? undefined : (input.description ?? current.description ?? undefined),
    kind: input.kind ?? current.kind,
    endpoint: input.endpoint ?? current.config.endpoint,
    credentials: patchStringMap(current.config.credentials, input.credentials),
    options: patchStringMap(current.config.options, input.options),
    enabled: input.enabled ?? current.enabled,
  }
  const record = await deps.downloadersRepo.update(id, merged, current.updatedAt)
  if (!record) throw new StaleWriteError()
  if (current.enabled && !record.enabled) await deps.downloaderHub?.closeSessions(id)
  return toSummary(deps, record)
}

export async function deleteDownloader(deps: Deps, id: string): Promise<boolean> {
  const current = await deps.downloadersRepo.get(id)
  if (!current) return false
  const deleted = await deps.downloadersRepo.delete(id, current.updatedAt)
  if (!deleted && (await deps.downloadersRepo.get(id))) throw new StaleWriteError()
  if (deleted) await deps.downloaderHub?.closeSessions(id)
  return deleted
}

export async function submitDownload(
  deps: Deps,
  input: CreateDownloadInput,
  idempotencyKey?: string,
): Promise<CreateDownloadResult> {
  const downloader = await deps.downloadersRepo.getEnabled(input.downloaderId)
  if (!downloader) throw new DownloadSubmissionRejectedError('Downloader is not available.')
  const gateway = deps.downloaderGateways[downloader.kind]
  const resolvedInput = { ...input, ...(await resolveDownloadSource(deps, input)) }
  if (!gateway.supportedSourceTypes.includes(resolvedInput.sourceType)) {
    const source = resolvedInput.sourceType === 'http' ? 'HTTP file' : resolvedInput.sourceType.replace('_', ' ')
    throw new DownloadSubmissionRejectedError(`${downloader.kind} does not support ${source} downloads.`)
  }

  const submission = idempotencyKey
    ? await gateway.submit(downloader.config, resolvedInput, idempotencyKey)
    : await gateway.submit(downloader.config, resolvedInput)

  return {
    downloaderId: downloader.id,
    status: 'submitted',
    externalTaskId: submission.externalTaskId,
  }
}

export async function resolveDownloadSource(
  deps: Deps,
  input: ResolvedDownloadSource,
): Promise<ResolvedDownloadSource> {
  if (input.sourceType !== 'torrent_url') return input

  const records = await deps.indexersRepo.listEnabled()
  const matchingIndexers = records.filter((indexer) =>
    deps.indexerGateways[indexer.kind].matchesDownloadUrl(indexer.config, input.uri),
  )
  if (matchingIndexers.length === 0) return input

  for (const indexer of matchingIndexers) {
    const resolved = await deps.indexerGateways[indexer.kind].resolveDownloadSource(indexer.config, input.uri)
    if (resolved) return resolved
  }

  throw new DownloadSubmissionRejectedError('Prowlarr download URL could not be resolved.')
}

export async function checkDownloaderHealth(deps: Deps, id: string): Promise<DownloaderHealth | null> {
  const downloader = await deps.downloadersRepo.get(id)
  if (!downloader) return null

  const checkedAt = new Date().toISOString()
  const result = await probeDownloader(deps, downloader)
  const updated = await deps.downloadersRepo.setHealth(id, { ...result, checkedAt })
  if (!updated) return null

  return {
    status: updated.healthStatus === 'online' ? 'online' : 'offline',
    message: updated.healthMessage || result.message,
    checkedAt: updated.healthCheckedAt || checkedAt,
  }
}

async function probeDownloader(
  deps: Deps,
  downloader: DownloaderRecord,
): Promise<{ status: 'online' | 'offline'; message: string }> {
  if (!deps.downloaderHub) {
    return { status: 'offline', message: 'Downloader hub is not configured.' }
  }
  try {
    const hubStatus = await deps.downloaderHub.getStatus(downloader.id)
    if (hubStatus.online) {
      const version = hubStatus.agentVersion ? ` (${hubStatus.agentVersion})` : ''
      return { status: 'online', message: `Agent connected${version}.` }
    }
    return { status: 'offline', message: 'No agent connected.' }
  } catch (error) {
    return {
      status: 'offline',
      message: error instanceof Error ? error.message : 'Agent hub check failed.',
    }
  }
}

const AGENT_TOKEN_PREFIX = 'airkino_agt_'

export async function issueDownloaderToken(
  deps: Deps,
  downloaderId: string,
  origin: string,
): Promise<DownloaderTokenCreated> {
  const current = await deps.downloadersRepo.get(downloaderId)
  if (!current) throw new ResourceNotFoundError('Downloader not found.')
  const token = `${AGENT_TOKEN_PREFIX}${randomBase64Url(32)}`
  const tokenPrefix = token.slice(0, AGENT_TOKEN_PREFIX.length + 6)
  const tokenHash = await hashSecret(token)
  const now = new Date().toISOString()
  const updated = await deps.downloadersRepo.update(
    downloaderId,
    {
      description: current.description ?? undefined,
      kind: current.kind,
      endpoint: current.config.endpoint,
      credentials: {
        ...current.config.credentials,
        tokenHash,
        tokenPrefix,
        tokenIssuedAt: now,
      },
      options: current.config.options,
      enabled: current.enabled,
    },
    current.updatedAt,
  )
  if (!updated) throw new StaleWriteError()

  const wsOrigin = toWebSocketOrigin(origin)
  return {
    id: generateUuidV7(),
    downloaderId,
    token,
    tokenPrefix,
    sessionUrl: `${wsOrigin}/api/downloaders/${downloaderId}/session`,
    createdAt: now,
  }
}

export async function authenticateDownloaderSession(
  deps: Deps,
  downloaderId: string,
  bearerToken: string,
): Promise<{ downloaderId: string } | null> {
  const token = bearerToken.trim()
  if (!token) return null
  const record = await deps.downloadersRepo.get(downloaderId)
  if (record?.kind !== 'airkino_agent' || !record.enabled) return null
  const storedHash = record.config.credentials.tokenHash
  if (!storedHash) return null
  const providedHash = await hashSecret(token)
  if (!timingSafeEqualHex(storedHash, providedHash)) return null
  return { downloaderId: record.id }
}

const JOIN_CODE_PREFIX = 'akj_'
const JOIN_CODE_TTL_MS = 24 * 60 * 60 * 1000
/** The replay store's issuer for proofs by node keys. */
const NODE_PROOF_ISSUER = 'airkino-node'
/** How long a proof's jti is remembered (ADR 0007). */
const NODE_PROOF_REPLAY_SECONDS = 300

export class InvalidJoinCodeError extends Error {}
export class DownloaderDisabledError extends Error {}

/** Issues a one-time join code for the downloader and revokes its unused ones. */
export async function issueDownloaderJoinCode(
  deps: Deps,
  downloaderId: string,
  instanceUrl: string,
  now = Date.now(),
): Promise<DownloaderJoinCode> {
  const current = await deps.downloadersRepo.get(downloaderId)
  if (!current) throw new ResourceNotFoundError('Downloader not found.')
  const joinCode = `${JOIN_CODE_PREFIX}${randomBase64Url(32)}`
  const expiresAt = now + JOIN_CODE_TTL_MS
  await deps.downloadersRepo.issueJoinCode({
    id: generateUuidV7(),
    downloaderId,
    codeHash: await hashSecret(joinCode),
    expiresAt,
    now,
  })
  return { joinCode, instanceUrl, expiresAt: new Date(expiresAt).toISOString() }
}

/**
 * Binds the proving node key to the join code's downloader and consumes the
 * code. A key already bound there is replaced, and its sessions are closed.
 */
export async function joinDownloader(
  deps: Deps,
  input: DownloaderJoinInput,
  request: { method: string; url: string; proof: string | undefined },
  now = Date.now(),
): Promise<DownloaderJoinResult> {
  const proof = await verifyNodeProof(deps, request, now)
  if (proof.publicKey.x !== input.nodePublicKey.x) {
    throw new InvalidNodeProofError('The node public key is not the key that signed the proof.')
  }
  const code = await deps.downloadersRepo.findJoinCode(await hashSecret(input.joinCode), now)
  if (!code) throw new InvalidJoinCodeError('The join code is unknown, used or expired.')
  const downloader = await deps.downloadersRepo.get(code.downloaderId)
  if (!downloader) throw new InvalidJoinCodeError('The join code is unknown, used or expired.')
  if (!downloader.enabled) throw new DownloaderDisabledError('The downloader is disabled.')

  const bound = await deps.downloadersRepo.bindNode({
    joinCodeId: code.id,
    downloaderId: downloader.id,
    node: {
      publicKey: proof.publicKey,
      keyThumbprint: proof.keyThumbprint,
      nodeName: input.nodeName?.trim() || null,
      agentVersion: input.agentVersion?.trim() || null,
      joinedAt: new Date(now).toISOString(),
    },
    now,
  })
  if (!bound) throw new InvalidJoinCodeError('The join code is unknown, used or expired.')
  const previous = downloader.node?.keyThumbprint
  if (previous && previous !== proof.keyThumbprint) await deps.downloaderHub?.closeSessions(downloader.id, previous)

  const origin = new URL(request.url).origin
  return {
    downloaderId: downloader.id,
    sessionUrl: `${toWebSocketOrigin(origin)}/api/downloaders/${downloader.id}/session`,
    nodeKeyThumbprint: proof.keyThumbprint,
  }
}

/**
 * Authenticates a session request by a DPoP proof from the key bound to the
 * enabled downloader. Returns null for any other key or downloader.
 */
export async function authenticateNodeSession(
  deps: Deps,
  downloaderId: string,
  request: { method: string; url: string; proof: string | undefined },
  now = Date.now(),
): Promise<{ downloaderId: string; keyThumbprint: string } | null> {
  const proof = await verifyNodeProof(deps, request, now)
  const record = await deps.downloadersRepo.get(downloaderId)
  if (!record?.enabled || record.node?.keyThumbprint !== proof.keyThumbprint) return null
  return { downloaderId: record.id, keyThumbprint: proof.keyThumbprint }
}

async function verifyNodeProof(
  deps: Deps,
  request: { method: string; url: string; proof: string | undefined },
  now: number,
): Promise<NodeProof> {
  const proof = await deps.nodeProofVerifier.verify(request.proof, request)
  const accepted = await deps.identityRepo.recordDpopProof(
    NODE_PROOF_ISSUER,
    proof.jti,
    proof.keyThumbprint,
    new Date((proof.iat + NODE_PROOF_REPLAY_SECONDS) * 1000).toISOString(),
    new Date(now).toISOString(),
  )
  if (!accepted) throw new InvalidNodeProofError('The DPoP proof was already used.')
  return proof
}

function toWebSocketOrigin(origin: string): string {
  return origin.replace(/^http:/u, 'ws:').replace(/^https:/u, 'wss:')
}

function randomBase64Url(byteLength: number): string {
  const bytes = new Uint8Array(byteLength)
  crypto.getRandomValues(bytes)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('=', '').replaceAll('+', '-').replaceAll('/', '_')
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return diff === 0
}

function toSummary(deps: Deps, record: DownloaderRecord): DownloaderSummary {
  return {
    id: record.id,
    description: record.description,
    kind: record.kind,
    supportedSourceTypes: [...deps.downloaderGateways[record.kind].supportedSourceTypes],
    endpoint: record.config.endpoint,
    enabled: record.enabled,
    healthStatus: record.healthStatus,
    healthMessage: record.healthMessage,
    healthCheckedAt: record.healthCheckedAt,
    node: record.node
      ? {
          keyThumbprint: record.node.keyThumbprint,
          nodeName: record.node.nodeName,
          joinedAt: record.node.joinedAt,
          agentVersion: record.node.agentVersion,
        }
      : null,
    usesLegacyToken: !record.node && Boolean(record.config.credentials.tokenHash),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  }
}

function toChoice(deps: Deps, record: DownloaderRecord): DownloaderChoice {
  return {
    id: record.id,
    description: record.description,
    kind: record.kind,
    supportedSourceTypes: [...deps.downloaderGateways[record.kind].supportedSourceTypes],
    enabled: record.enabled,
    healthStatus: record.healthStatus,
  }
}

function toDetails(deps: Deps, record: DownloaderRecord): DownloaderDetails {
  return {
    ...toSummary(deps, record),
    configuredCredentials: Object.keys(record.config.credentials).sort(),
    options: record.config.options,
  }
}
