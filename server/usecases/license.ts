import { decryptConnectorPayload, encryptConnectorPayload } from '@server/domain/connector-credentials'
import { generateUuidV7 } from '@server/domain/uuidv7'
import { maskLicenseCode, usagePeriod } from '@shared/editions'
import { ENTITLEMENT_ENDED_ERROR, HOSTED_DOWNLOAD_ENTITLEMENT, type InstanceLicense } from '@shared/types'
import type { Deps } from './deps'
import { issueJoinCode } from './downloaders'
import {
  type Charter,
  type CharterLicense,
  type CharterSync,
  CharterUnauthorizedError,
  type CharterUsageReport,
  type InstanceKey,
  type InstanceRegistrationRecord,
  type Licensing,
} from './ports'

/** How long the join code handed to Charter for the hosted downloader is valid (ADR 0007 Contract 1). */
const HOSTED_JOIN_CODE_TTL_MS = 60 * 60 * 1000
const HOSTED_DOWNLOADER_DESCRIPTION = 'Hosted download'

/** The license as last synced, without calling Charter. */
export async function getLicense(deps: Deps): Promise<InstanceLicense> {
  if (!deps.licensing) return { configured: false }
  return toInstanceLicense(await deps.instanceRegistrationsRepo.get())
}

/**
 * Registers the instance key with Charter when it is not registered (or no
 * longer known), syncs the license, and provisions or ends hosted download to
 * match it (ADR 0008). Without Charter, or without a license that grants
 * hosted download, hosted download ends.
 */
export async function syncLicense(deps: Deps, secret: string, now = Date.now()): Promise<InstanceLicense> {
  const { licensing } = deps
  if (!licensing) {
    await endHostedDownload(deps, now)
    return getLicense(deps)
  }
  const { registration, key } = await registeredKey(deps, licensing.charter, secret, now)
  const usage = await usageReport(deps, now)
  const synced = await withRegistration(deps, licensing, key, registration, now, () =>
    licensing.charter.sync(key, { instanceUrl: licensing.instanceUrl, version: licensing.version, usage }),
  )
  await applySync(deps, licensing, key, registration, synced, now)
  return getLicense(deps)
}

/**
 * Binds the license a licence code stands for to this instance, then applies it at once,
 * as a sync does, so Pro and hosted download need no redeploy (ADR 0010).
 */
export async function activateLicense(
  deps: Deps,
  secret: string,
  licenseCode: string,
  now = Date.now(),
): Promise<InstanceLicense> {
  const { licensing } = deps
  if (!licensing) throw new LicensingUnavailableError()
  const code = licenseCode.trim()
  const { registration, key } = await registeredKey(deps, licensing.charter, secret, now)
  const usage = await usageReport(deps, now)
  const synced = await withRegistration(deps, licensing, key, registration, now, () =>
    licensing.charter.activate(key, {
      licenseCode: code,
      instanceUrl: licensing.instanceUrl,
      version: licensing.version,
      usage,
    }),
  )
  await deps.instanceRegistrationsRepo.saveActivation(registration.id, { licenseCodeHint: maskLicenseCode(code), now })
  await applySync(deps, licensing, key, registration, synced, now)
  return getLicense(deps)
}

/** No Charter is configured, so there is nothing to activate a licence code with. */
export class LicensingUnavailableError extends Error {
  constructor() {
    super('This instance is not connected to Charter.')
    this.name = 'LicensingUnavailableError'
  }
}

async function registeredKey(deps: Deps, charter: Charter, secret: string, now: number) {
  const registration =
    (await deps.instanceRegistrationsRepo.get()) ?? (await createRegistration(deps, charter, secret, now))
  const key: InstanceKey = {
    privateJwk: (await decryptConnectorPayload(secret, registration.privateKeyEncrypted)) as JsonWebKey,
    thumbprint: registration.keyThumbprint,
  }
  return { registration, key }
}

/** This month's metered hosted-download traffic, reported with every sync (ADR 0010). */
async function usageReport(deps: Deps, now: number): Promise<CharterUsageReport | undefined> {
  if (!deps.hostedUsageRepo) return undefined
  return { hostedDownload: await deps.hostedUsageRepo.get(usagePeriod(now)) }
}

/** Saves what Charter returned and provisions or ends hosted download to match it. */
async function applySync(
  deps: Deps,
  licensing: Licensing,
  key: InstanceKey,
  registration: InstanceRegistrationRecord,
  synced: CharterSync,
  now: number,
) {
  await deps.instanceRegistrationsRepo.saveSync(registration.id, { ...synced, now })
  const service = synced.license && hostedDownloadService(synced.license)
  if (service) await provisionHostedDownload(deps, licensing, key, service, now)
  else await endHostedDownload(deps, now)
}

async function createRegistration(deps: Deps, charter: Charter, secret: string, now: number) {
  const key = await charter.generateKey()
  return deps.instanceRegistrationsRepo.create({
    id: generateUuidV7(),
    keyThumbprint: key.thumbprint,
    privateKeyEncrypted: await encryptConnectorPayload(secret, key.privateJwk),
    now,
  })
}

/** Calls Charter, registering first when the key is not registered yet or Charter no longer knows it. */
async function withRegistration(
  deps: Deps,
  licensing: Licensing,
  key: InstanceKey,
  registration: InstanceRegistrationRecord,
  now: number,
  call: () => Promise<CharterSync>,
): Promise<CharterSync> {
  const input = { instanceUrl: licensing.instanceUrl, version: licensing.version }
  const register = async () => {
    const { instanceId } = await licensing.charter.register(key, input)
    await deps.instanceRegistrationsRepo.saveRegistration(registration.id, instanceId, now)
  }
  if (!registration.instanceId) await register()
  try {
    return await call()
  } catch (error) {
    if (!(error instanceof CharterUnauthorizedError) || !registration.instanceId) throw error
  }
  await register()
  return call()
}

function hostedDownloadService(license: CharterLicense) {
  if (!license.entitlements.includes(HOSTED_DOWNLOAD_ENTITLEMENT)) return null
  return license.services.find((service) => service.key === HOSTED_DOWNLOAD_ENTITLEMENT) ?? null
}

/**
 * Makes sure the enabled hosted downloader exists and asks the hosted-download
 * service to attach a node to it, with a fresh join code while no node is bound.
 */
async function provisionHostedDownload(
  deps: Deps,
  licensing: Licensing,
  key: InstanceKey,
  service: { endpoint: string },
  now: number,
) {
  const timestamp = new Date(now).toISOString()
  const existing = await deps.downloadersRepo.ensureHosted({
    description: HOSTED_DOWNLOADER_DESCRIPTION,
    now: timestamp,
  })
  // Enabled before Charter hears of it, so the node it sends can join at once.
  const downloader = existing.enabled
    ? existing
    : ((await deps.downloadersRepo.provisionHosted(existing.id, existing.attachment, timestamp)) ?? existing)
  const joinCode = downloader.node
    ? undefined
    : (await issueJoinCode(deps, downloader.id, licensing.instanceUrl, HOSTED_JOIN_CODE_TTL_MS, now)).joinCode
  const attachment = await licensing.charter.attach(key, service.endpoint, {
    instanceUrl: licensing.instanceUrl,
    joinUrl: `${licensing.instanceUrl}/api/downloaders/joins`,
    downloaderId: downloader.id,
    ...(joinCode ? { joinCode } : {}),
  })
  await deps.downloadersRepo.provisionHosted(downloader.id, attachment, timestamp)
}

/**
 * Disables the hosted downloader, forgets its node and unused join codes,
 * closes its sessions and fails its unfinished downloads with
 * `entitlement_ended`, so they can be retried on another downloader. Charter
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

function toInstanceLicense(registration: InstanceRegistrationRecord | null): InstanceLicense {
  const license = registration?.license
  return {
    configured: true,
    ...(registration?.instanceId ? { instanceId: registration.instanceId } : {}),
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
    ...(registration?.syncedAt ? { syncedAt: new Date(registration.syncedAt).toISOString() } : {}),
  }
}
