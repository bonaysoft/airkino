import { generateUuidV7 } from '@server/kernel/domain/uuidv7'
import { ResourceNotFoundError, StaleWriteError } from '@server/kernel/errors'
import { hashSecret } from '@server/modules/identity'
import { patchStringMap } from '@server/modules/metadata'
import {
  assertWithinLimit,
  attachHostedDownload,
  CloudRefusedError,
  type HostedAttach,
  noteHostedFailure,
  noteHostedRefusal,
} from '@server/modules/platform'
import {
  type CreateDownloadInput,
  type CreateDownloadResult,
  type DownloaderChoice,
  type DownloaderDetails,
  type DownloaderHealth,
  type DownloaderInput,
  type DownloaderJoinCode,
  type DownloaderJoinInput,
  type DownloaderJoinResult,
  type DownloaderSummary,
  ENTITLEMENT_ENDED_ERROR,
  HOSTED_DOWNLOADER_KIND,
} from '@shared/types/acquisition'
import type { ConnectionPatch } from '@shared/types/common'
import {
  type DownloaderNodePresence,
  type DownloaderNodeRecord,
  type DownloaderRecord,
  DownloadSubmissionRejectedError,
  InvalidNodeProofError,
  type NodeProof,
  type ResolvedDownloadSource,
} from '../ports'
import type { Deps } from './deps'

/** How far back a downloader's recent work counts. */
const ACTIVITY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

/** Every downloader, with what runs on it and what it fetched in the last 7 days (administrators). */
export async function listDownloaders(deps: Deps, now = Date.now()): Promise<DownloaderSummary[]> {
  const [records, activity] = await Promise.all([
    deps.downloadersRepo.list(),
    deps.downloadsRepo.activityByDownloader(new Date(now - ACTIVITY_WINDOW_MS).toISOString()),
  ])
  const byDownloader = new Map(activity.map(({ downloaderId, ...rest }) => [downloaderId, rest]))
  return records.map((record) => ({
    ...toSummary(deps, record),
    activity: byDownloader.get(record.id) ?? { activeCount: 0, unfinishedCount: 0, downloadBps: 0, weekBytes: 0 },
  }))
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

/** An administrator tried to change or remove the hosted downloader, which only the license sync manages. */
export class ManagedDownloaderError extends Error {
  constructor() {
    super('The hosted downloader is managed by the license and cannot be changed.')
    this.name = 'ManagedDownloaderError'
  }
}

/** The download nodes Community's limit counts (ADR 0010), by name: every downloader but the hosted one. */
export async function countedDownloadNodes(deps: Pick<Deps, 'downloadersRepo'>): Promise<string[]> {
  return (await deps.downloadersRepo.list())
    .filter((item) => item.kind !== HOSTED_DOWNLOADER_KIND)
    .map((item) => item.node?.nodeName || item.description || item.kind)
}

export async function createDownloader(deps: Deps, input: DownloaderInput): Promise<DownloaderSummary> {
  await assertWithinLimit(deps, 'downloadNodes', async () => (await countedDownloadNodes(deps)).length)
  return toSummary(deps, await deps.downloadersRepo.create(input))
}

export async function updateDownloader(
  deps: Deps,
  id: string,
  input: ConnectionPatch<DownloaderInput>,
): Promise<DownloaderSummary | null> {
  const current = await deps.downloadersRepo.get(id)
  if (!current) return null
  if (current.kind === HOSTED_DOWNLOADER_KIND) throw new ManagedDownloaderError()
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
  if (current.kind === HOSTED_DOWNLOADER_KIND) throw new ManagedDownloaderError()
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

  if (idempotencyKey) await gateway.submit(downloader.config, resolvedInput, idempotencyKey)
  else await gateway.submit(downloader.config, resolvedInput)

  return { downloaderId: downloader.id, status: 'submitted' }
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

/** Records a node's session opening (online) or its last session closing (offline). */
export async function recordNodePresence(
  deps: Deps,
  downloaderId: string,
  presence: DownloaderNodePresence,
): Promise<void> {
  await deps.downloadersRepo.recordNodePresence(downloaderId, {
    ...presence,
    agentVersion: presence.agentVersion?.trim() || null,
    platform: presence.platform?.trim().slice(0, 100) || null,
  })
}

/** The credentials an agent token issued before node keys left on its downloader. */
const AGENT_TOKEN_CREDENTIALS = ['tokenHash', 'tokenPrefix', 'tokenIssuedAt']

/**
 * Whether this is the downloader's legacy agent token: an airkino_agent with the
 * token's hash and no node key. A bound node key retires the token.
 */
async function acceptsAgentToken(record: DownloaderRecord, agentToken: string): Promise<boolean> {
  const storedHash = record.config.credentials.tokenHash
  const token = agentToken.trim()
  if (record.kind !== 'airkino_agent' || record.node || !storedHash || !token) return false
  return timingSafeEqualHex(storedHash, await hashSecret(token))
}

/**
 * Authenticates a session opened with a legacy agent token. Deprecated: agents
 * released before node keys use it until they update and exchange the token.
 */
export async function authenticateDownloaderSession(
  deps: Deps,
  downloaderId: string,
  bearerToken: string,
): Promise<{ downloaderId: string } | null> {
  const record = await deps.downloadersRepo.get(downloaderId)
  if (!record?.enabled || !(await acceptsAgentToken(record, bearerToken))) return null
  return { downloaderId: record.id }
}

const JOIN_CODE_PREFIX = 'akj_'
const JOIN_CODE_TTL_MS = 24 * 60 * 60 * 1000
/** The replay store's issuer for proofs by node keys. */
const NODE_PROOF_ISSUER = 'airkino-node'
/** How long a proof's jti is remembered (ADR 0007). */
const NODE_PROOF_REPLAY_SECONDS = 300

export class InvalidJoinCodeError extends Error {}
export class InvalidAgentTokenError extends Error {}
export class DownloaderDisabledError extends Error {}

/** Issues an administrator's one-time join code for the downloader and revokes its unused ones. */
export async function issueDownloaderJoinCode(
  deps: Deps,
  downloaderId: string,
  instanceUrl: string,
  now = Date.now(),
): Promise<DownloaderJoinCode> {
  const current = await deps.downloadersRepo.get(downloaderId)
  if (!current) throw new ResourceNotFoundError('Downloader not found.')
  if (current.kind === HOSTED_DOWNLOADER_KIND) throw new ManagedDownloaderError()
  return issueJoinCode(deps, downloaderId, instanceUrl, JOIN_CODE_TTL_MS, now)
}

/** Issues a one-time join code valid for `ttlMs` and revokes the downloader's unused ones. */
export async function issueJoinCode(
  deps: Deps,
  downloaderId: string,
  instanceUrl: string,
  ttlMs: number,
  now: number,
): Promise<DownloaderJoinCode> {
  const joinCode = `${JOIN_CODE_PREFIX}${randomBase64Url(32)}`
  const expiresAt = now + ttlMs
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
 * Binds the proving node key to a downloader: the join code's, consuming the
 * code, or the agent token's, retiring the token. A node downloader's key
 * already bound there is replaced, and its sessions are closed; the hosted
 * downloader keeps its other nodes (ADR 0014).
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
  const node: DownloaderNodeRecord = {
    id: generateUuidV7(),
    publicKey: proof.publicKey,
    keyThumbprint: proof.keyThumbprint,
    nodeName: input.nodeName?.trim() || null,
    agentVersion: input.agentVersion?.trim() || null,
    platform: input.platform?.trim() || null,
    joinedAt: new Date(now).toISOString(),
    lastSeenAt: null,
  }
  const downloader =
    'joinCode' in input
      ? await bindWithJoinCode(deps, input.joinCode, node, now)
      : await bindWithAgentToken(deps, input.downloaderId, input.agentToken, node)
  if (downloader.kind !== HOSTED_DOWNLOADER_KIND) {
    for (const previous of downloader.nodes) {
      if (previous.keyThumbprint !== proof.keyThumbprint) {
        await deps.downloaderHub?.closeSessions(downloader.id, previous.keyThumbprint)
      }
    }
  }

  const origin = new URL(request.url).origin
  return {
    downloaderId: downloader.id,
    sessionUrl: `${toWebSocketOrigin(origin)}/api/downloaders/${downloader.id}/session`,
    nodeKeyThumbprint: proof.keyThumbprint,
  }
}

/** Binds the node to the code's downloader; returns the downloader as it was before. */
async function bindWithJoinCode(
  deps: Deps,
  joinCode: string,
  node: DownloaderNodeRecord,
  now: number,
): Promise<DownloaderRecord> {
  const code = await deps.downloadersRepo.findJoinCode(await hashSecret(joinCode), now)
  if (!code) throw new InvalidJoinCodeError('The join code is unknown, used or expired.')
  const downloader = await deps.downloadersRepo.get(code.downloaderId)
  if (!downloader) throw new InvalidJoinCodeError('The join code is unknown, used or expired.')
  if (!downloader.enabled) throw new DownloaderDisabledError('The downloader is disabled.')
  const bound = await deps.downloadersRepo.bindNode({
    joinCodeId: code.id,
    downloaderId: downloader.id,
    node,
    replace: downloader.kind !== HOSTED_DOWNLOADER_KIND,
    now,
  })
  if (!bound) throw new InvalidJoinCodeError('The join code is unknown, used or expired.')
  return downloader
}

/**
 * Exchanges a legacy agent token for the node key (ADR 0007, migration from
 * agent tokens): binds the key and deletes the token, so it stops working
 * everywhere. Returns the downloader as it was before.
 */
async function bindWithAgentToken(
  deps: Deps,
  downloaderId: string,
  agentToken: string,
  node: DownloaderNodeRecord,
): Promise<DownloaderRecord> {
  const downloader = await deps.downloadersRepo.get(downloaderId)
  if (!downloader || !(await acceptsAgentToken(downloader, agentToken))) {
    throw new InvalidAgentTokenError('The agent token is unknown or was already exchanged.')
  }
  if (!downloader.enabled) throw new DownloaderDisabledError('The downloader is disabled.')
  const credentials = Object.fromEntries(
    Object.entries(downloader.config.credentials).filter(([name]) => !AGENT_TOKEN_CREDENTIALS.includes(name)),
  )
  const bound = await deps.downloadersRepo.exchangeAgentToken({
    downloaderId,
    expectedUpdatedAt: downloader.updatedAt,
    credentials,
    node,
  })
  if (!bound) throw new StaleWriteError()
  return downloader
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
): Promise<{ downloaderId: string; keyThumbprint: string; nodeId: string } | null> {
  const proof = await verifyNodeProof(deps, request, now)
  const record = await deps.downloadersRepo.get(downloaderId)
  const node = record?.nodes.find((item) => item.keyThumbprint === proof.keyThumbprint)
  if (!record?.enabled || !node) return null
  return { downloaderId: record.id, keyThumbprint: proof.keyThumbprint, nodeId: node.id }
}

async function verifyNodeProof(
  deps: Deps,
  request: { method: string; url: string; proof: string | undefined },
  now: number,
): Promise<NodeProof> {
  const proof = await deps.nodeProofVerifier.verify(request.proof, request)
  // The proof holds its own lease until it is too old to be accepted, so it is accepted once.
  const accepted = await deps.leases.acquire(
    `dpop-proof:${NODE_PROOF_ISSUER}:${proof.keyThumbprint}:${proof.jti}`,
    proof.keyThumbprint,
    now,
    (proof.iat + NODE_PROOF_REPLAY_SECONDS) * 1000,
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
          platform: record.node.platform,
          lastSeenAt: record.node.lastSeenAt,
        }
      : null,
    usesLegacyToken: !record.node && Boolean(record.config.credentials.tokenHash),
    ...(record.attachment ? { attachment: record.attachment } : {}),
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

/** How long the join code handed to the cloud for the hosted downloader is valid (ADR 0007 Contract 1). */
const HOSTED_JOIN_CODE_TTL_MS = 60 * 60 * 1000
const HOSTED_DOWNLOADER_DESCRIPTION = 'Hosted download'

/**
 * After a license sync (`license.synced`): provisions the hosted downloader when the account may
 * use the hosted-download service at `hostedDownloadEndpoint`, or ends it when it may not (ADR
 * 0011, ADR 0014). It keeps what the service refused, or why provisioning failed otherwise, for
 * the license to show and the sync to answer with; a failure is also thrown, so it is retried.
 * Safe to run twice: provisioning makes sure the downloader exists and asks the service again,
 * and ending one that already ended changes nothing.
 */
export async function followLicense(
  deps: Deps,
  synced: { hostedDownloadEndpoint: string | null },
  now = Date.now(),
): Promise<void> {
  const endpoint = synced.hostedDownloadEndpoint
  if (!endpoint) {
    await endHostedDownload(deps, now)
    await noteHostedRefusal(deps, null, now)
    await noteHostedFailure(deps, null, now)
    return
  }
  try {
    await provisionHostedDownload(deps, (input) => attachHostedDownload(deps, endpoint, input), now)
    await noteHostedRefusal(deps, null, now)
    await noteHostedFailure(deps, null, now)
  } catch (error) {
    // A refusal is the administrator's to act on; anything else is retried.
    if (error instanceof CloudRefusedError && error.reason !== 'instance-claimed') {
      await noteHostedRefusal(deps, error.reason, now)
      await noteHostedFailure(deps, null, now)
      return
    }
    await noteHostedFailure(deps, error, now)
    throw error
  }
}

/**
 * Makes sure the enabled hosted downloader exists and asks the hosted-download service to
 * attach nodes to it, with a fresh join code while no node is bound. While the cloud has
 * joined fewer nodes than it wants, another code refreshes the attachment, and the cloud
 * hands it to a node not yet joined (ADR 0014).
 */
async function provisionHostedDownload(deps: Deps, attach: HostedAttach, now: number) {
  const timestamp = new Date(now).toISOString()
  const existing = await deps.downloadersRepo.ensureHosted({
    description: HOSTED_DOWNLOADER_DESCRIPTION,
    now: timestamp,
  })
  // Enabled before the cloud hears of it, so the node it sends can join at once.
  const downloader = existing.enabled
    ? existing
    : ((await deps.downloadersRepo.provisionHosted(existing.id, existing.attachment, timestamp)) ?? existing)
  const attachWith = async (withCode: boolean) => {
    const joinCode = withCode
      ? (await issueJoinCode(deps, downloader.id, deps.licensing.instanceUrl, HOSTED_JOIN_CODE_TTL_MS, now)).joinCode
      : undefined
    return attach({ downloaderId: downloader.id, ...(joinCode ? { joinCode } : {}) })
  }
  const withCode = downloader.nodes.length === 0
  let attachment = await attachWith(withCode)
  if (!withCode && (attachment.nodes?.length ?? 1) < (attachment.nodesWanted ?? 1)) attachment = await attachWith(true)
  await deps.downloadersRepo.provisionHosted(downloader.id, attachment, timestamp)
}

/**
 * Disables the hosted downloader, forgets its node and unused join codes,
 * closes its sessions and fails its unfinished downloads with
 * `entitlement_ended`, so they can be retried on another downloader. The cloud
 * is not called: it has already stopped serving the attachment.
 */
async function endHostedDownload(deps: Deps, now: number) {
  const hosted = await deps.downloadersRepo.getHosted()
  if (!hosted) return
  await deps.downloadersRepo.revokeHosted(hosted.id, now)
  await deps.downloaderHub?.closeSessions(hosted.id)
  const failed = await deps.downloadsRepo.failUnfinished(
    hosted.id,
    ENTITLEMENT_ENDED_ERROR,
    new Date(now).toISOString(),
  )
  for (const download of failed) await deps.streamBuffer.deleteDownload(download.id)
}
