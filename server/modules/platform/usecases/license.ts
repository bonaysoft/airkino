import type { CloudRegistration, CloudRegistrationKey } from '@shared/settings'
import {
  HOSTED_DOWNLOAD_SERVICE,
  type HostedFailure,
  type HostedRefusal,
  type InstanceClaim,
  type InstanceLicense,
} from '@shared/types/platform'
import { ConnectorCredentialsUnreadableError } from '../domain/connector-credentials'
import {
  type Cloud,
  CloudRefusedError,
  CloudUnauthorizedError,
  CloudUnavailableError,
  type Events,
  type HostedAttach,
  type Licensing,
  type SiteSettings,
} from '../ports'
import { defineEvent } from './events'

/**
 * What a license sync reads and writes: the site's settings, the cloud this instance registers
 * with, and the events it tells the sync by.
 */
export interface LicenseDeps {
  siteSettings: SiteSettings
  licensing: Licensing
  events: Events
}

/**
 * The license was synced (ADR 0025). `hostedDownloadEndpoint` is where the hosted-download service
 * attaches nodes, or null when the account may not use it, so hosted download ends.
 */
export const licenseSynced = defineEvent<{ hostedDownloadEndpoint: string | null }>('license.synced')

/** The license, account and services as last synced, without calling the cloud. */
export async function getLicense(deps: Pick<LicenseDeps, 'siteSettings'>): Promise<InstanceLicense> {
  return toInstanceLicense(await deps.siteSettings.get('cloud_registration'))
}

/**
 * Registers the instance key with the cloud when it is not registered (or no
 * longer known), syncs the license, and publishes `license.synced`, on which
 * acquisition provisions or ends hosted download to match the services its
 * account may use (ADR 0011). The answer is read after the subscribers ran, so it
 * shows what the hosted-download service refused, and provisioning that failed
 * otherwise fails the sync with the error it met.
 */
export async function syncLicense(deps: LicenseDeps, now = Date.now()): Promise<InstanceLicense> {
  const { licensing } = deps
  const { registration, key } = await registeredKey(deps, licensing.cloud, now)
  const synced = await withRegistration(deps, licensing, key, registration, now, () =>
    licensing.cloud.sync(key, { instanceUrl: licensing.instanceUrl, version: licensing.version }),
  )
  await saveRegistration(deps, { ...synced, syncedAt: now }, now)
  const service = synced.services.find((item) => item.key === HOSTED_DOWNLOAD_SERVICE)
  await deps.events.publish(licenseSynced({ hostedDownloadEndpoint: service?.endpoint ?? null }))
  const failure = (await deps.siteSettings.get('cloud_registration'))?.hostedFailure
  if (failure) throw hostedFailureError(failure)
  return getLicense(deps)
}

/**
 * Asks the hosted-download service at `endpoint` to attach nodes to the hosted downloader, as
 * this instance (ADR 0011, ADR 0014). Acquisition, which owns the downloader, calls it.
 */
export async function attachHostedDownload(
  deps: Pick<LicenseDeps, 'siteSettings' | 'licensing'>,
  endpoint: string,
  input: Parameters<HostedAttach>[0],
): ReturnType<HostedAttach> {
  const { licensing } = deps
  const key = await deps.siteSettings.get('cloud_registration_key')
  if (!key) throw new CloudUnauthorizedError('The instance has no key to attach hosted download with.')
  return licensing.cloud.attach(key, endpoint, {
    instanceUrl: licensing.instanceUrl,
    joinUrl: `${licensing.instanceUrl}/api/downloaders/joins`,
    ...input,
  })
}

/**
 * Keeps what the hosted-download service last refused, or null once it attached or hosted
 * download ended, for the license to show. Acquisition, which asks the service, says which.
 */
export async function noteHostedRefusal(
  deps: Pick<LicenseDeps, 'siteSettings'>,
  refusal: HostedRefusal | null,
  now: number,
): Promise<void> {
  const current = await deps.siteSettings.get('cloud_registration')
  if ((current?.hostedRefusal ?? null) === refusal) return
  await saveRegistration(deps, { hostedRefusal: refusal }, now)
}

/** Why provisioning hosted download failed, other than the cloud refusing it, as the license keeps it. */
export interface HostedFailureRecord {
  reason: HostedFailure
  message: string
}

/**
 * Keeps why provisioning the hosted node failed other than by a refusal, or null once it attached
 * or hosted download ended, for the license to show and the next sync to answer with.
 * Acquisition, which provisions it, says which.
 */
export async function noteHostedFailure(
  deps: Pick<LicenseDeps, 'siteSettings'>,
  error: unknown,
  now: number,
): Promise<void> {
  const failure = error === null ? null : hostedFailureOf(error)
  const current = (await deps.siteSettings.get('cloud_registration'))?.hostedFailure ?? null
  if (current?.reason === failure?.reason && current?.message === failure?.message) return
  await saveRegistration(deps, { hostedFailure: failure }, now)
}

function hostedFailureOf(error: unknown): HostedFailureRecord {
  const message = error instanceof Error ? error.message : String(error)
  if (error instanceof CloudUnavailableError) return { reason: 'cloud-unavailable', message }
  if (error instanceof CloudUnauthorizedError) return { reason: 'cloud-unauthorized', message }
  if (error instanceof CloudRefusedError && error.reason === 'instance-claimed')
    return { reason: 'instance-claimed', message }
  return { reason: 'attach-failed', message }
}

/** The error provisioning met, as the sync that ran it answers with it. */
function hostedFailureError({ reason, message }: HostedFailureRecord): Error {
  if (reason === 'cloud-unavailable') return new CloudUnavailableError(message)
  if (reason === 'cloud-unauthorized') return new CloudUnauthorizedError(message)
  if (reason === 'instance-claimed') return new CloudRefusedError('instance-claimed', message)
  return new Error(message)
}

/**
 * Starts a claim of this instance by a cloud account (ADR 0011): the administrator approves the
 * returned code in the cloud, and the next sync shows the account. When the instance already
 * belongs to an account, it syncs so the account shows, and the refusal is rethrown.
 */
export async function startClaim(deps: LicenseDeps, now = Date.now()): Promise<InstanceClaim> {
  const { licensing } = deps
  const { registration, key } = await registeredKey(deps, licensing.cloud, now)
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
      await syncLicense(deps, now).catch(() => undefined)
    }
    throw error
  }
}

const UNREGISTERED: CloudRegistration = {
  instanceId: null,
  license: null,
  account: null,
  services: [],
  links: null,
  hostedRefusal: null,
  syncedAt: null,
}

/**
 * The instance's registration with the key it signs requests with, for a transport that proves
 * itself to the cloud. A key sealed under another instance secret is left out, so its requests
 * go unsigned rather than fail.
 */
export async function readInstanceIdentity(
  deps: Pick<LicenseDeps, 'siteSettings'>,
): Promise<(CloudRegistration & { privateJwk?: JsonWebKey }) | null> {
  const registration = await deps.siteSettings.get('cloud_registration')
  if (!registration) return null
  try {
    return { ...registration, privateJwk: (await deps.siteSettings.get('cloud_registration_key'))?.privateJwk }
  } catch (error) {
    if (error instanceof ConnectorCredentialsUnreadableError) return registration
    throw error
  }
}

/** The instance key and registration, created on first use; another request racing this one gets the same pair. */
async function registeredKey(deps: LicenseDeps, cloud: Cloud, now: number) {
  const stored = await deps.siteSettings.getMany(['cloud_registration', 'cloud_registration_key'])
  const key = stored.cloud_registration_key ?? (await createKey(deps, cloud, now))
  const registration =
    stored.cloud_registration ?? (await deps.siteSettings.getOrInsert('cloud_registration', UNREGISTERED, now))
  return { registration, key }
}

async function createKey(deps: LicenseDeps, cloud: Cloud, now: number): Promise<CloudRegistrationKey> {
  return deps.siteSettings.getOrInsert('cloud_registration_key', await cloud.generateKey(), now)
}

/** Changes the stored registration; the caller holds the one it read at the start of the sync. */
async function saveRegistration(
  deps: Pick<LicenseDeps, 'siteSettings'>,
  patch: Partial<CloudRegistration>,
  now: number,
) {
  const current = (await deps.siteSettings.get('cloud_registration')) ?? UNREGISTERED
  await deps.siteSettings.set('cloud_registration', { ...current, ...patch }, now)
}

/** Calls the cloud, registering first when the key is not registered yet or the cloud no longer knows it. */
async function withRegistration<T>(
  deps: LicenseDeps,
  licensing: Licensing,
  key: CloudRegistrationKey,
  registration: CloudRegistration,
  now: number,
  call: () => Promise<T>,
): Promise<T> {
  const input = { instanceUrl: licensing.instanceUrl, version: licensing.version }
  const register = async () => {
    const { instanceId } = await licensing.cloud.register(key, input)
    await saveRegistration(deps, { instanceId }, now)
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

function toInstanceLicense(registration: CloudRegistration | null): InstanceLicense {
  const license = registration?.license
  return {
    manageUrl: registration?.links?.manage ?? null,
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
    ...(registration?.hostedFailure ? { hostedFailure: registration.hostedFailure.reason } : {}),
    ...(registration?.syncedAt ? { syncedAt: new Date(registration.syncedAt).toISOString() } : {}),
  }
}
