import {
  decryptConnectorPayload,
  encryptConnectorPayload,
  validateConnectorCredentialsSecret,
} from '@server/domain/connector-credentials'
import type { Env } from '@server/env'
import { ResourceConflictError, ResourceNotFoundError } from '@server/kernel/errors'
import { hashSecret } from '@server/modules/identity'
import type {
  ConnectorLoginAttempt,
  ConnectorProviderSummary,
  MusicSourceSignIn,
  MusicSourceSummary,
} from '@shared/types'
import type { Deps } from './deps'
import { getMusicPlatform, musicPlatformCanDownload, musicPlatformConnectorDefinition } from './music-platforms'
import { saveSignedInMusicSource, toMusicSourceSummary } from './music-sources'
import type {
  ConnectorAuthContinueInput,
  ConnectorAuthStartInput,
  ConnectorAuthTransition,
  ConnectorLoginAttemptRecord,
  MusicPlatform,
} from './ports'

// Signing a music service's account in. Only the administrator signs one in, as the instance's
// music source; a member links a public profile instead (see music-profiles.ts).

export function listConnectorProviders(deps: Deps): ConnectorProviderSummary[] {
  return [
    // A member links their public profile on a music service that has them.
    ...[...deps.musicPlatforms.values()]
      .filter((platform) => platform.capabilities.includes('profiles'))
      .map((platform) => ({ kind: platform.id, ...musicPlatformConnectorDefinition(platform) })),
    // Trakt is offered only when the instance has a Trakt app.
    ...(deps.trakt ? [{ kind: 'trakt', authModes: ['device'], capabilities: ['library.import' as const] }] : []),
  ]
}

/** An administrator signs a music service's paid account in as the instance's music source. */
export async function startMusicSourceSignIn(
  deps: Deps,
  env: Env,
  userId: string,
  input: { platform: string } & ConnectorAuthStartInput,
): Promise<MusicSourceSignIn> {
  if (!musicPlatformCanDownload(deps.musicPlatforms.get(input.platform))) {
    throw new Error(`${input.platform} cannot serve as a music source.`)
  }
  validateConnectorCredentialsSecret(env.connectorCredentialsSecret)
  const platform = getMusicPlatform(deps, input.platform)
  if (!platform.accountAuth?.modes.includes(input.method)) {
    throw new Error(`Connector ${input.platform} does not support ${input.method} authentication.`)
  }

  const transition = await platform.accountAuth.start({ method: input.method, input: input.input })
  const now = new Date().toISOString()
  const attempt = await createAttempt(deps, env, userId, input.platform, input.method, transition, now)
  const source = await completeLogin(deps, env, platform, transition)
  if (attempt.status === 'pending' && attempt.challenge?.type === 'qr')
    await deps.connectorLoginQueue.enqueue({ userId, attemptId: attempt.id }, 2)
  return { attempt: toLoginAttempt(attempt), source }
}

export async function getMusicSourceSignIn(deps: Deps, userId: string, attemptId: string): Promise<MusicSourceSignIn> {
  const attempt = await expireAttemptIfNeeded(deps, await getAttempt(deps, userId, attemptId))
  return { attempt: toLoginAttempt(attempt), source: await signedInSource(deps, attempt) }
}

export interface ConnectorLoginPollMessage {
  type: 'connector_login_poll'
  userId: string
  attemptId: string
  traceparent?: string
  tracestate?: string
}

export async function processConnectorLoginPoll(
  deps: Deps,
  env: Env,
  message: ConnectorLoginPollMessage,
): Promise<number | null> {
  try {
    return await withLoginLease(deps, message.attemptId, async () => {
      const current = await deps.connectorLoginAttemptsRepo.get(message.userId, message.attemptId)
      if (current?.status !== 'pending' || current.challenge?.type !== 'qr') return null
      const result = await continueLogin(deps, env, current, { action: 'poll', input: {} })
      return result.status === 'pending' && result.challenge?.type === 'qr' ? 2 : null
    })
  } catch (error) {
    if (error instanceof ResourceConflictError) return 2
    throw error
  }
}

export async function getConnectorChallengeResponse(deps: Deps, userId: string, attemptId: string) {
  const attempt = await getAttempt(deps, userId, attemptId)
  if (!attempt.responseSubmittedAt) throw new ResourceNotFoundError('Challenge response not found.')
  return { attemptId, submittedAt: attempt.responseSubmittedAt }
}

export async function submitConnectorChallengeResponse(
  deps: Deps,
  env: Env,
  userId: string,
  attemptId: string,
  input: Record<string, string>,
) {
  return withLoginLease(deps, attemptId, () => applyConnectorChallengeResponse(deps, env, userId, attemptId, input))
}

async function withLoginLease<T>(deps: Deps, attemptId: string, work: () => Promise<T>): Promise<T> {
  const laneKey = `connector-login:${attemptId}`
  const owner = crypto.randomUUID()
  const now = new Date()
  const lease = await deps.dispatchLanesRepo.acquire(
    laneKey,
    owner,
    now.toISOString(),
    new Date(now.getTime() + 60_000).toISOString(),
  )
  if (!lease.acquired) throw new ResourceConflictError('The login attempt is already being updated.')
  try {
    return await work()
  } finally {
    const releasedAt = new Date().toISOString()
    await deps.dispatchLanesRepo.release(laneKey, owner, releasedAt, releasedAt)
  }
}

async function applyConnectorChallengeResponse(
  deps: Deps,
  env: Env,
  userId: string,
  attemptId: string,
  input: Record<string, string>,
) {
  const current = await getAttempt(deps, userId, attemptId)
  const responseHash = await hashSecret(
    `${env.connectorCredentialsSecret}:${JSON.stringify(Object.entries(input).sort(([a], [b]) => a.localeCompare(b)))}`,
  )
  if (current.responseHash) {
    if (current.responseHash !== responseHash)
      throw new ResourceConflictError('This challenge already has a different accepted response.')
    return { response: await getConnectorChallengeResponse(deps, userId, attemptId), created: false }
  }
  if (current.status !== 'pending' || current.challenge?.type !== 'form')
    throw new ResourceConflictError('This attempt is not waiting for a form response.')
  const result = await continueLogin(deps, env, current, { action: current.challenge.action, input })
  const submittedAt = new Date().toISOString()
  const updated = await deps.connectorLoginAttemptsRepo.update(userId, attemptId, {
    responseHash,
    responseSubmittedAt: submittedAt,
  })
  if (!updated) throw new ResourceNotFoundError('Login attempt not found.')
  if (result.status === 'pending' && result.challenge?.type === 'qr')
    await deps.connectorLoginQueue.enqueue({ userId, attemptId }, 2)
  return { response: { attemptId, submittedAt }, created: true }
}

async function continueLogin(
  deps: Deps,
  env: Env,
  current: ConnectorLoginAttemptRecord,
  input: ConnectorAuthContinueInput,
): Promise<ConnectorLoginAttemptRecord> {
  validateConnectorCredentialsSecret(env.connectorCredentialsSecret)
  const attempt = await expireAttemptIfNeeded(deps, current)
  if (attempt.status !== 'pending') return attempt
  if (!attempt.stateEncrypted) throw new Error('Connector login attempt has no provider state.')

  const platform = getMusicPlatform(deps, attempt.kind)
  if (!platform.accountAuth) throw new Error(`Connector ${attempt.kind} does not support sign-in.`)
  const state = await decryptConnectorPayload(env.connectorCredentialsSecret, attempt.stateEncrypted)
  const transition = await platform.accountAuth.continue(state, input)
  await completeLogin(deps, env, platform, transition)
  return updateAttempt(deps, env, attempt, transition)
}

async function createAttempt(
  deps: Deps,
  env: Env,
  userId: string,
  kind: string,
  method: string,
  transition: ConnectorAuthTransition,
  now: string,
): Promise<ConnectorLoginAttemptRecord> {
  const record = transitionRecord(
    {
      id: crypto.randomUUID(),
      userId,
      kind,
      purpose: 'music_source',
      method,
      stateEncrypted: null,
      challenge: null,
      status: 'pending',
      expiresAt: now,
      createdAt: now,
      updatedAt: now,
    },
    transition,
    await encryptTransitionState(env, transition),
    now,
  )
  await deps.connectorLoginAttemptsRepo.create(record)
  return record
}

async function updateAttempt(
  deps: Deps,
  env: Env,
  attempt: ConnectorLoginAttemptRecord,
  transition: ConnectorAuthTransition,
): Promise<ConnectorLoginAttemptRecord> {
  const now = new Date().toISOString()
  const next = transitionRecord(attempt, transition, await encryptTransitionState(env, transition), now)
  const updated = await deps.connectorLoginAttemptsRepo.update(attempt.userId, attempt.id, {
    stateEncrypted: next.stateEncrypted,
    challenge: next.challenge,
    status: next.status,
    expiresAt: next.expiresAt,
    updatedAt: next.updatedAt,
  })
  if (!updated) throw new ResourceNotFoundError('Connector login attempt was not found.')
  return updated
}

function transitionRecord(
  attempt: ConnectorLoginAttemptRecord,
  transition: ConnectorAuthTransition,
  stateEncrypted: string | null,
  now: string,
): ConnectorLoginAttemptRecord {
  if (transition.status === 'pending') {
    return {
      ...attempt,
      stateEncrypted,
      challenge: transition.challenge,
      status: 'pending',
      expiresAt: transition.challenge.expiresAt,
      updatedAt: now,
    }
  }
  return {
    ...attempt,
    stateEncrypted: null,
    challenge: null,
    status: transition.status,
    expiresAt: now,
    updatedAt: now,
  }
}

function encryptTransitionState(env: Env, transition: ConnectorAuthTransition): Promise<string | null> {
  return transition.status === 'pending'
    ? encryptConnectorPayload(env.connectorCredentialsSecret, transition.state)
    : Promise.resolve(null)
}

/** Saves the music source a finished sign-in connected. */
async function completeLogin(
  deps: Deps,
  env: Env,
  platform: MusicPlatform,
  transition: ConnectorAuthTransition,
): Promise<MusicSourceSummary | null> {
  if (transition.status !== 'connected') return null
  const credentialsEncrypted = await encryptConnectorPayload(env.connectorCredentialsSecret, transition.credentials)
  return saveSignedInMusicSource(deps, platform, transition.account, credentialsEncrypted)
}

async function expireAttemptIfNeeded(
  deps: Deps,
  attempt: ConnectorLoginAttemptRecord,
): Promise<ConnectorLoginAttemptRecord> {
  if (attempt.status !== 'pending' || Date.parse(attempt.expiresAt) > Date.now()) return attempt
  const updated = await deps.connectorLoginAttemptsRepo.update(attempt.userId, attempt.id, {
    stateEncrypted: null,
    challenge: null,
    status: 'expired',
    updatedAt: new Date().toISOString(),
  })
  if (!updated) throw new ResourceNotFoundError('Connector login attempt was not found.')
  return updated
}

async function getAttempt(deps: Deps, userId: string, attemptId: string): Promise<ConnectorLoginAttemptRecord> {
  const attempt = await deps.connectorLoginAttemptsRepo.get(userId, attemptId)
  if (attempt?.purpose !== 'music_source') throw new ResourceNotFoundError('Connector login attempt was not found.')
  return attempt
}

async function signedInSource(deps: Deps, attempt: ConnectorLoginAttemptRecord): Promise<MusicSourceSummary | null> {
  if (attempt.status !== 'connected') return null
  const source = await deps.musicSourcesRepo.findByPlatform(attempt.kind)
  return source ? toMusicSourceSummary(source) : null
}

function toLoginAttempt(record: ConnectorLoginAttemptRecord): ConnectorLoginAttempt {
  return {
    id: record.id,
    kind: record.kind,
    method: record.method,
    status: record.status,
    challenge: record.challenge,
    expiresAt: record.expiresAt,
  }
}
