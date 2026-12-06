// Connecting Trakt with the OAuth device flow: the member enters a short code on trakt.tv, and
// the settings page checks back until Trakt says yes. The device code and the tokens are kept
// encrypted with the connector credentials secret; the API never returns them.

import type { Env } from '@server/env'
import { generateUuidV7 } from '@server/kernel/domain/uuidv7'
import { ResourceNotFoundError } from '@server/kernel/errors'
import {
  decryptConnectorPayload,
  encryptConnectorPayload,
  validateConnectorCredentialsSecret,
} from '@server/modules/platform'
import type { ConnectorAuthChallenge } from '@shared/types/acquisition'
import type { TraktDeviceLogin } from '@shared/types/subscriptions'
import type { ConnectorLoginAttemptRecord } from '../ports'
import { connectorPolicy, enqueueConnectorSync, toConnectorSummary } from './connectors'
import type { Deps } from './deps'
import { requireTrakt } from './trakt'

type DeviceChallenge = Extract<ConnectorAuthChallenge, { type: 'device' }>

/** Starts a Trakt sign-in; the member enters the returned code at the returned address. */
export async function startTraktLogin(deps: Deps, env: Env, userId: string): Promise<TraktDeviceLogin> {
  const trakt = requireTrakt(deps)
  validateConnectorCredentialsSecret(env.connectorCredentialsSecret)
  const code = await trakt.startDeviceLogin()
  const now = new Date()
  const challenge: DeviceChallenge = {
    type: 'device',
    url: code.verificationUrl,
    userCode: code.userCode,
    interval: code.interval,
    expiresAt: new Date(now.getTime() + code.expiresIn * 1000).toISOString(),
  }
  const record: ConnectorLoginAttemptRecord = {
    id: generateUuidV7(now.getTime()),
    userId,
    kind: 'trakt',
    purpose: 'connector',
    method: 'device',
    stateEncrypted: await encryptConnectorPayload(env.connectorCredentialsSecret, { deviceCode: code.deviceCode }),
    challenge,
    status: 'pending',
    expiresAt: challenge.expiresAt,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  }
  await deps.connectorLoginAttemptsRepo.create(record)
  return toLogin(record, challenge, 'pending', null)
}

/**
 * Asks Trakt once whether the member has entered the code. On yes the connector is saved with
 * the encrypted tokens and its first sync is queued.
 */
export async function checkTraktLogin(
  deps: Deps,
  env: Env,
  userId: string,
  attemptId: string,
): Promise<TraktDeviceLogin> {
  const attempt = await deps.connectorLoginAttemptsRepo.get(userId, attemptId)
  if (attempt?.kind !== 'trakt' || attempt.challenge?.type !== 'device')
    throw new ResourceNotFoundError('Trakt sign-in not found.')
  const challenge = attempt.challenge
  if (attempt.status === 'connected')
    return toLogin(attempt, challenge, 'connected', await savedConnector(deps, userId))
  if (attempt.status === 'expired') return toLogin(attempt, challenge, 'expired', null)
  if (Date.parse(attempt.expiresAt) <= Date.now() || !attempt.stateEncrypted) {
    await finish(deps, attempt, 'expired')
    return toLogin(attempt, challenge, 'expired', null)
  }

  const trakt = requireTrakt(deps)
  const { deviceCode } = (await decryptConnectorPayload(env.connectorCredentialsSecret, attempt.stateEncrypted)) as {
    deviceCode: string
  }
  const poll = await trakt.pollDeviceLogin(deviceCode)
  if (poll.status === 'pending') return toLogin(attempt, challenge, 'pending', null)
  if (poll.status === 'slow_down') {
    const slower = { ...challenge, interval: challenge.interval + 5 }
    await deps.connectorLoginAttemptsRepo.update(userId, attempt.id, {
      challenge: slower,
      updatedAt: new Date().toISOString(),
    })
    return toLogin(attempt, slower, 'pending', null)
  }
  if (poll.status !== 'authorized') {
    // Another check may have used the code a moment ago; its result stands.
    const latest = await deps.connectorLoginAttemptsRepo.get(userId, attempt.id)
    if (latest?.status === 'connected')
      return toLogin(latest, challenge, 'connected', await savedConnector(deps, userId))
    await finish(deps, attempt, 'expired')
    return toLogin(attempt, challenge, poll.status === 'denied' ? 'denied' : 'expired', null)
  }

  const account = await trakt.account(poll.tokens.accessToken)
  const current = await deps.connectorsRepo.findByKind(userId, 'trakt')
  const record = await deps.connectorsRepo.save(userId, 'trakt', {
    externalAccountId: account.username,
    displayName: account.name,
    avatarUrl: account.avatarUrl,
    settings: { ...current?.settings, requestPolicy: current ? (connectorPolicy(current) ?? 'save') : 'save' },
    credentialsEncrypted: await encryptConnectorPayload(env.connectorCredentialsSecret, poll.tokens),
    status: 'connected',
    enabled: true,
  })
  await finish(deps, attempt, 'connected')
  await enqueueConnectorSync(deps, userId, record.id, `trakt-login:${attempt.id}`)
  return toLogin(attempt, challenge, 'connected', toConnectorSummary(deps, record))
}

async function finish(deps: Deps, attempt: ConnectorLoginAttemptRecord, status: 'connected' | 'expired') {
  await deps.connectorLoginAttemptsRepo.update(attempt.userId, attempt.id, {
    stateEncrypted: null,
    status,
    updatedAt: new Date().toISOString(),
  })
}

async function savedConnector(deps: Deps, userId: string) {
  const record = await deps.connectorsRepo.findByKind(userId, 'trakt')
  return record ? toConnectorSummary(deps, record) : null
}

function toLogin(
  attempt: ConnectorLoginAttemptRecord,
  challenge: DeviceChallenge,
  status: TraktDeviceLogin['status'],
  connector: TraktDeviceLogin['connector'],
): TraktDeviceLogin {
  return {
    id: attempt.id,
    status,
    userCode: challenge.userCode,
    verificationUrl: challenge.url,
    interval: challenge.interval,
    expiresAt: challenge.expiresAt,
    connector,
  }
}
