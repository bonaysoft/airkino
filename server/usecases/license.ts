import { decryptConnectorPayload, encryptConnectorPayload } from '@server/domain/connector-credentials'
import { generateUuidV7 } from '@server/domain/uuidv7'
import {
  ENTITLEMENT_ENDED_ERROR,
  HOSTED_DOWNLOAD_SERVICE,
  type InstanceClaim,
  type InstanceLicense,
} from '@shared/types'
import type { Deps } from './deps'
import { issueJoinCode } from './downloaders'
import {
  type Cloud,
  CloudRefusedError,
  type CloudService,
  type CloudSync,
  CloudUnauthorizedError,
  type InstanceKey,
  type InstanceRegistrationRecord,
  type Licensing,
} from './ports'

/** How long the join code handed to the cloud for the hosted downloader is valid (ADR 0007 Contract 1). */
const HOSTED_JOIN_CODE_TTL_MS = 60 * 60 * 1000
const HOSTED_DOWNLOADER_DESCRIPTION = 'Hosted download'

/** The license, account and services as last synced, without calling the cloud. */
export async function getLicense(deps: Deps): Promise<InstanceLicense> {
  return toInstanceLicense(deps.licensing, await deps.instanceRegistrationsRepo.get())
}

/**
 * Registers the instance key with the cloud when it is not registered (or no
 * longer known), syncs the license, and provisions or ends hosted download to
 * match the services its account may use (ADR 0011). Without hosted download
 * among those services, hosted download ends.
 */
export async function syncLicense(deps: Deps, secret: string, now = Date.now()): Promise<InstanceLicense> {
  const { licensing } = deps
  const { registration, key } = await registeredKey(deps, licensing.cloud, secret, now)
  const synced = await withRegistration(deps, licensing, key, registration, now, () =>
    licensing.cloud.sync(key, { instanceUrl: licensing.instanceUrl, version: licensing.version }),
  )
  await applySync(deps, licensing, key, registration, synced, now)
  return getLicense(deps)
}

/**
 * Starts a claim of this instance by a cloud account (ADR 0011): the administrator approves the
 * returned code in the cloud, and the next sync shows the account. When the instance already
 * belongs to an account, it syncs so the account shows, and the refusal is rethrown.
 */
export async function startClaim(deps: Deps, secret: string, now = Date.now()): Promise<InstanceClaim> {
  const { licensing } = deps
  const { registration, key } = await registeredKey(deps, licensing.cloud, secret, now)
  try {
    const claim = await withRegistration(deps, licensing, key, registration, now, () => licensing.cloud.claim(key))
    return {
      userCode: claim.userCode,
      verificationUri: claim.verificationUri,
      verificationUriComplete: claim.verificationUriComplete,
      expiresAt: new Date(now + claim.expiresIn * 1000).toISOString(),
    }
  } catch (error) {
    if (error instanceof CloudRefusedError && error.reason === 'instance-claimed') {
      // Best effort: the account shows once a sync lands; the refusal is what the caller needs.
      await syncLicense(deps, secret, now).catch(() => undefined)
    }
    throw error
  }
}

async function registeredKey(deps: Deps, cloud: Cloud, secret: string, now: number) {
  const registration =
    (await deps.instanceRegistrationsRepo.get()) ?? (await createRegistration(deps, cloud, secret, now))
  const key: InstanceKey = {
    privateJwk: (await decryptConnectorPayload(secret, registration.privateKeyEncrypted)) as JsonWebKey,
    thumbprint: registration.keyThumbprint,
  }
  return { registration, key }
}

/**
 * Saves what the cloud returned and provisions or ends hosted download to match the account's
 * services. A refused attachment is saved for the administrator to see; the sync still succeeds.
 */
async function applySync(
  deps: Deps,
  licensing: Licensing,
  key: InstanceKey,
  registration: InstanceRegistrationRecord,
  synced: CloudSync,
  now: number,
) {
  await deps.instanceRegistrationsRepo.saveSync(registration.id, { ...synced, now })
  const service = synced.services.find((item) => item.key === HOSTED_DOWNLOAD_SERVICE)
  const clearRefusal = async () => {
    if (registration.hostedRefusal) await deps.instanceRegistrationsRepo.saveHostedRefusal(registration.id, null, now)
  }
  if (!service) {
    await endHostedDownload(deps, now)
    await clearRefusal()
    return
  }
  try {
    await provisionHostedDownload(deps, licensing, key, service, now)
    await clearRefusal()
  } catch (error) {
    if (!(error instanceof CloudRefusedError) || error.reason === 'instance-claimed') throw error
    await deps.instanceRegistrationsRepo.saveHostedRefusal(registration.id, error.reason, now)
  }
}

async function createRegistration(deps: Deps, cloud: Cloud, secret: string, now: number) {
  const key = await cloud.generateKey()
  return deps.instanceRegistrationsRepo.create({
    id: generateUuidV7(),
    keyThumbprint: key.thumbprint,
    privateKeyEncrypted: await encryptConnectorPayload(secret, key.privateJwk),
    now,
  })
}

/** Calls the cloud, registering first when the key is not registered yet or the cloud no longer knows it. */
async function withRegistration<T>(
  deps: Deps,
  licensing: Licensing,
  key: InstanceKey,
  registration: InstanceRegistrationRecord,
  now: number,
  call: () => Promise<T>,
): Promise<T> {
  const input = { instanceUrl: licensing.instanceUrl, version: licensing.version }
  const register = async () => {
    const { instanceId } = await licensing.cloud.register(key, input)
    await deps.instanceRegistrationsRepo.saveRegistration(registration.id, instanceId, now)
  }
  if (!registration.instanceId) await register()
  try {
    return await call()
  } catch (error) {
    if (!(error instanceof CloudUnauthorizedError) || !registration.instanceId) throw error
  }
  await register()
  return call()
}

/**
 * Makes sure the enabled hosted downloader exists and asks the hosted-download service to
 * attach nodes to it, with a fresh join code while no node is bound. While the cloud has
 * joined fewer nodes than it wants, another code refreshes the attachment, and the cloud
 * hands it to a node not yet joined (ADR 0014).
 */
async function provisionHostedDownload(
  deps: Deps,
  licensing: Licensing,
  key: InstanceKey,
  service: CloudService,
  now: number,
) {
  const timestamp = new Date(now).toISOString()
  const existing = await deps.downloadersRepo.ensureHosted({
    description: HOSTED_DOWNLOADER_DESCRIPTION,
    now: timestamp,
  })
  // Enabled before the cloud hears of it, so the node it sends can join at once.
  const downloader = existing.enabled
    ? existing
    : ((await deps.downloadersRepo.provisionHosted(existing.id, existing.attachment, timestamp)) ?? existing)
  const attach = async (withCode: boolean) => {
    const joinCode = withCode
      ? (await issueJoinCode(deps, downloader.id, licensing.instanceUrl, HOSTED_JOIN_CODE_TTL_MS, now)).joinCode
      : undefined
    return licensing.cloud.attach(key, service.endpoint, {
      instanceUrl: licensing.instanceUrl,
      joinUrl: `${licensing.instanceUrl}/api/downloaders/joins`,
      downloaderId: downloader.id,
      ...(joinCode ? { joinCode } : {}),
    })
  }
  const withCode = downloader.nodes.length === 0
  let attachment = await attach(withCode)
  if (!withCode && (attachment.nodes?.length ?? 1) < (attachment.nodesWanted ?? 1)) attachment = await attach(true)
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

function toInstanceLicense(licensing: Licensing, registration: InstanceRegistrationRecord | null): InstanceLicense {
  const license = registration?.license
  return {
    manageUrl: licensing.manageUrl,
    ...(registration?.instanceId ? { instanceId: registration.instanceId } : {}),
    ...(registration?.account ? { account: { id: registration.account.id, name: registration.account.name } } : {}),
    services: (registration?.services ?? []).map(({ key, limits }) => ({ key, limits })),
    ...(license
      ? {
          license: {
            id: license.id,
            edition: license.edition,
            status: license.status,
            entitlements: license.entitlements,
            limits: license.limits,
          },
        }
      : {}),
    ...(registration?.hostedRefusal ? { hostedRefusal: registration.hostedRefusal } : {}),
    ...(registration?.syncedAt ? { syncedAt: new Date(registration.syncedAt).toISOString() } : {}),
  }
}
