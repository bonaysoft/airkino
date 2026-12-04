import {
  decryptConnectorPayload,
  encryptConnectorPayload,
  validateConnectorCredentialsSecret,
} from '@server/domain/connector-credentials'
import type { Env } from '@server/env'
import type {
  ConnectorLoginAttempt,
  ConnectorLoginPurpose,
  ConnectorLoginResult,
  ConnectorProviderSummary,
  ConnectorSummary,
  MusicSourceSignIn,
  MusicSourceSummary,
} from '@shared/types'
import { enqueueConnectorSync, toConnectorSummary } from './connectors'
import type { Deps } from './deps'
import { hashSecret } from './identity'
import { getMusicPlatform, musicPlatformCanDownload, musicPlatformConnectorDefinition } from './music-platforms'
import { saveSignedInMusicSource, toMusicSourceSummary } from './music-sources'
import type {
  ConnectedMusicAccount,
  ConnectorAuthContinueInput,
  ConnectorAuthStartInput,
  ConnectorAuthTransition,
  ConnectorLoginAttemptRecord,
  MusicPlatform,
} from './ports'
import { ResourceConflictError, ResourceNotFoundError } from './resource-errors'

export function listConnectorProviders(deps: Deps): ConnectorProviderSummary[] {
  return [
    ...[...deps.musicPlatforms.values()]
      .filter((platform) => platform.accountAuth)
      .map((platform) => ({ kind: platform.id, ...musicPlatformConnectorDefinition(platform) })),
    // Trakt is offered only when the instance has a Trakt app.
    ...(deps.trakt ? [{ kind: 'trakt', authModes: ['device'], capabilities: ['library.import' as const] }] : []),
  ]
}

/** What a sign-in made once it connected: the member's connector, or the instance's music source. */
interface SignedIn {
  connector: ConnectorSummary | null
  source: MusicSourceSummary | null
}

const NOTHING_SIGNED_IN: SignedIn = { connector: null, source: null }

/** A member signs their own account in, as a connector (playlist sync). */
export async function startConnectorLogin(
  deps: Deps,
  env: Env,
  userId: string,
  input: { kind: string } & ConnectorAuthStartInput,
): Promise<ConnectorLoginResult> {
  const result = await startLogin(deps, env, userId, 'connector', input)
  return { attempt: toLoginAttempt(result.attempt), connector: result.connector }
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
  const result = await startLogin(deps, env, userId, 'music_source', {
    kind: input.platform,
    method: input.method,
    input: input.input,
  })
  return { attempt: toLoginAttempt(result.attempt), source: result.source }
}

export async function getMusicSourceSignIn(deps: Deps, userId: string, attemptId: string): Promise<MusicSourceSignIn> {
  const attempt = await expireAttemptIfNeeded(deps, await getAttempt(deps, userId, attemptId, 'music_source'))
  return { attempt: toLoginAttempt(attempt), source: await signedInSource(deps, attempt) }
}

async function startLogin(
  deps: Deps,
  env: Env,
  userId: string,
  purpose: ConnectorLoginPurpose,
  input: { kind: string } & ConnectorAuthStartInput,
): Promise<SignedIn & { attempt: ConnectorLoginAttemptRecord }> {
  validateConnectorCredentialsSecret(env.connectorCredentialsSecret)
  const platform = getMusicPlatform(deps, input.kind)
  if (!platform.accountAuth?.modes.includes(input.method)) {
    throw new Error(`Connector ${input.kind} does not support ${input.method} authentication.`)
  }

  const transition = await platform.accountAuth.start({ method: input.method, input: input.input })
  const now = new Date().toISOString()
  const attempt = await createAttempt(deps, env, userId, purpose, input.kind, input.method, transition, now)
  const signedIn = await completeLogin(deps, env, attempt, platform, transition)
  if (attempt.status === 'pending' && attempt.challenge?.type === 'qr')
    await deps.connectorLoginQueue.enqueue({ userId, attemptId: attempt.id }, 2)
  return { attempt, ...signedIn }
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
      return result.attempt.status === 'pending' && result.attempt.challenge?.type === 'qr' ? 2 : null
    })
  } catch (error) {
    if (error instanceof ResourceConflictError) return 2
    throw error
  }
}

export async function getConnectorChallengeResponse(
  deps: Deps,
  userId: string,
  attemptId: string,
  purpose: ConnectorLoginPurpose = 'connector',
) {
  const attempt = await getAttempt(deps, userId, attemptId, purpose)
  if (!attempt.responseSubmittedAt) throw new ResourceNotFoundError('Challenge response not found.')
  return { attemptId, submittedAt: attempt.responseSubmittedAt }
}

export async function submitConnectorChallengeResponse(
  deps: Deps,
  env: Env,
  userId: string,
  attemptId: string,
  input: Record<string, string>,
  purpose: ConnectorLoginPurpose = 'connector',
) {
  return withLoginLease(deps, attemptId, () =>
    applyConnectorChallengeResponse(deps, env, userId, attemptId, input, purpose),
  )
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
  purpose: ConnectorLoginPurpose,
) {
  const current = await getAttempt(deps, userId, attemptId, purpose)
  const responseHash = await hashSecret(
    `${env.connectorCredentialsSecret}:${JSON.stringify(Object.entries(input).sort(([a], [b]) => a.localeCompare(b)))}`,
  )
  if (current.responseHash) {
    if (current.responseHash !== responseHash)
      throw new ResourceConflictError('This challenge already has a different accepted response.')
    return { response: await getConnectorChallengeResponse(deps, userId, attemptId, purpose), created: false }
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
  if (result.attempt.status === 'pending' && result.attempt.challenge?.type === 'qr')
    await deps.connectorLoginQueue.enqueue({ userId, attemptId }, 2)
  return { response: { attemptId, submittedAt }, created: true }
}

export async function getConnectorLoginAttempt(
  deps: Deps,
  userId: string,
  attemptId: string,
): Promise<ConnectorLoginResult> {
  const current = await getAttempt(deps, userId, attemptId, 'connector')
  const attempt = await expireAttemptIfNeeded(deps, current)
  const connector = attempt.status === 'connected' ? await findConnector(deps, userId, attempt.kind) : null
  return { attempt: toLoginAttempt(attempt), connector }
}

export async function continueConnectorLogin(
  deps: Deps,
  env: Env,
  userId: string,
  attemptId: string,
  input: ConnectorAuthContinueInput,
): Promise<ConnectorLoginResult> {
  const result = await continueLogin(deps, env, await getAttempt(deps, userId, attemptId, 'connector'), input)
  return { attempt: toLoginAttempt(result.attempt), connector: result.connector }
}

async function continueLogin(
  deps: Deps,
  env: Env,
  current: ConnectorLoginAttemptRecord,
  input: ConnectorAuthContinueInput,
): Promise<SignedIn & { attempt: ConnectorLoginAttemptRecord }> {
  validateConnectorCredentialsSecret(env.connectorCredentialsSecret)
  const attempt = await expireAttemptIfNeeded(deps, current)
  if (attempt.status !== 'pending') {
    if (attempt.status !== 'connected') return { attempt, ...NOTHING_SIGNED_IN }
    return attempt.purpose === 'music_source'
      ? { attempt, connector: null, source: await signedInSource(deps, attempt) }
      : { attempt, connector: await findConnector(deps, attempt.userId, attempt.kind), source: null }
  }
  if (!attempt.stateEncrypted) throw new Error('Connector login attempt has no provider state.')

  const platform = getMusicPlatform(deps, attempt.kind)
  if (!platform.accountAuth) throw new Error(`Connector ${attempt.kind} does not support sign-in.`)
  const state = await decryptConnectorPayload(env.connectorCredentialsSecret, attempt.stateEncrypted)
  const transition = await platform.accountAuth.continue(state, input)
  const signedIn = await completeLogin(deps, env, attempt, platform, transition)
  const updated = await updateAttempt(deps, env, attempt, transition)
  return { attempt: updated, ...signedIn }
}

async function createAttempt(
  deps: Deps,
  env: Env,
  userId: string,
  purpose: ConnectorLoginPurpose,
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
      purpose,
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

async function completeLogin(
  deps: Deps,
  env: Env,
  attempt: ConnectorLoginAttemptRecord,
  platform: MusicPlatform,
  transition: ConnectorAuthTransition,
): Promise<SignedIn> {
  if (transition.status !== 'connected') return NOTHING_SIGNED_IN
  const credentialsEncrypted = await encryptConnectorPayload(env.connectorCredentialsSecret, transition.credentials)
  if (attempt.purpose === 'music_source') {
    return {
      connector: null,
      source: await saveSignedInMusicSource(deps, platform, transition.account, credentialsEncrypted),
    }
  }
  return {
    connector: await saveConnectedConnector(
      deps,
      attempt.userId,
      platform,
      transition.account,
      credentialsEncrypted,
      attempt.id,
    ),
    source: null,
  }
}

async function saveConnectedConnector(
  deps: Deps,
  userId: string,
  platform: MusicPlatform,
  account: ConnectedMusicAccount,
  credentialsEncrypted: string,
  attemptId: string,
): Promise<ConnectorSummary> {
  const record = await deps.connectorsRepo.save(userId, platform.id, {
    externalAccountId: account.externalAccountId,
    displayName: account.displayName,
    avatarUrl: account.avatarUrl,
    settings: {},
    credentialsEncrypted,
    status: 'connected',
    enabled: true,
  })
  await enqueueConnectorSync(deps, userId, record.id, `connector-login:${attemptId}`)
  return toConnectorSummary(deps, record)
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

async function getAttempt(
  deps: Deps,
  userId: string,
  attemptId: string,
  purpose: ConnectorLoginPurpose,
): Promise<ConnectorLoginAttemptRecord> {
  const attempt = await deps.connectorLoginAttemptsRepo.get(userId, attemptId)
  if (attempt?.purpose !== purpose) throw new ResourceNotFoundError('Connector login attempt was not found.')
  return attempt
}

async function signedInSource(deps: Deps, attempt: ConnectorLoginAttemptRecord): Promise<MusicSourceSummary | null> {
  if (attempt.status !== 'connected') return null
  const source = await deps.musicSourcesRepo.findByPlatform(attempt.kind)
  return source ? toMusicSourceSummary(source) : null
}

async function findConnector(deps: Deps, userId: string, kind: string): Promise<ConnectorSummary | null> {
  const record = await deps.connectorsRepo.findByKind(userId, kind)
  return record ? toConnectorSummary(deps, record) : null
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
