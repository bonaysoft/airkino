import { ConnectorCredentialsUnreadableError } from '@server/domain/connector-credentials'
import type { CloudRegistration, CloudRegistrationKey } from '@shared/settings'
import { HOSTED_DOWNLOAD_SERVICE, type InstanceClaim, type InstanceLicense } from '@shared/types'
import {
  type Cloud,
  CloudRefusedError,
  type CloudSync,
  CloudUnauthorizedError,
  type HostedDownloads,
  type Licensing,
  type SiteSettings,
} from '../ports'

/** What a license sync reads and writes: the site's settings and the cloud this instance registers with. */
export interface LicenseDeps {
  siteSettings: SiteSettings
  licensing: Licensing
}

/** The license, account and services as last synced, without calling the cloud. */
export async function getLicense(deps: Pick<LicenseDeps, 'siteSettings'>): Promise<InstanceLicense> {
  return toInstanceLicense(await deps.siteSettings.get('cloud_registration'))
}

/**
 * Registers the instance key with the cloud when it is not registered (or no
 * longer known), syncs the license, and provisions or ends hosted download to
 * match the services its account may use (ADR 0011). Without hosted download
 * among those services, hosted download ends. `hosted` is the hosted downloader,
 * which acquisition owns.
 */
export async function syncLicense(
  deps: LicenseDeps,
  hosted: HostedDownloads,
  now = Date.now(),
): Promise<InstanceLicense> {
  const { licensing } = deps
  const { registration, key } = await registeredKey(deps, licensing.cloud, now)
  const synced = await withRegistration(deps, licensing, key, registration, now, () =>
    licensing.cloud.sync(key, { instanceUrl: licensing.instanceUrl, version: licensing.version }),
  )
  await applySync(deps, hosted, licensing, key, registration, synced, now)
  return getLicense(deps)
}

/**
 * Starts a claim of this instance by a cloud account (ADR 0011): the administrator approves the
 * returned code in the cloud, and the next sync shows the account. When the instance already
 * belongs to an account, it syncs so the account shows, and the refusal is rethrown.
 */
export async function startClaim(deps: LicenseDeps, hosted: HostedDownloads, now = Date.now()): Promise<InstanceClaim> {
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
      await syncLicense(deps, hosted, now).catch(() => undefined)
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

/**
 * Saves what the cloud returned and provisions or ends hosted download to match the account's
 * services. A refused attachment is saved for the administrator to see; the sync still succeeds.
 */
async function applySync(
  deps: LicenseDeps,
  hosted: HostedDownloads,
  licensing: Licensing,
  key: CloudRegistrationKey,
  registration: CloudRegistration,
  synced: CloudSync,
  now: number,
) {
  await saveRegistration(deps, { ...synced, syncedAt: now }, now)
  const service = synced.services.find((item) => item.key === HOSTED_DOWNLOAD_SERVICE)
  const clearRefusal = async () => {
    if (registration.hostedRefusal) await saveRegistration(deps, { hostedRefusal: null }, now)
  }
  if (!service) {
    await hosted.end(now)
    await clearRefusal()
    return
  }
  try {
    await hosted.provision(
      (input) =>
        licensing.cloud.attach(key, service.endpoint, {
          instanceUrl: licensing.instanceUrl,
          joinUrl: `${licensing.instanceUrl}/api/downloaders/joins`,
          ...input,
        }),
      now,
    )
    await clearRefusal()
  } catch (error) {
    if (!(error instanceof CloudRefusedError) || error.reason === 'instance-claimed') throw error
    await saveRegistration(deps, { hostedRefusal: error.reason }, now)
  }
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
    ...(registration?.syncedAt ? { syncedAt: new Date(registration.syncedAt).toISOString() } : {}),
  }
}
