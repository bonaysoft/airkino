import { generateUuidV7 } from '@server/kernel/domain/uuidv7'
import type {
  CloudCertificateImageRef,
  CloudRegistration,
  CloudRegistrationKey,
  LicenseCertificateImage,
} from '@shared/settings'
import {
  HOSTED_DOWNLOAD_SERVICE,
  type HostedFailure,
  type HostedRefusal,
  type InstanceClaim,
  type InstanceLicense,
  type LicenseSync,
} from '@shared/types/platform'
import { ConnectorCredentialsUnreadableError } from '../domain/connector-credentials'
import {
  type Cloud,
  CloudRefusedError,
  CloudUnauthorizedError,
  CloudUnavailableError,
  type Events,
  type HostedAttach,
  type Job,
  type JobsRepo,
  type Licensing,
  type SiteSettings,
} from '../ports'
import { defineEvent } from './events'
import { readJob, recordFinishedJob } from './jobs'

export interface LicenseDeps {
  siteSettings: SiteSettings
  licensing: Licensing
  events: Events
}

export const licenseSynced = defineEvent<{ hostedDownloadEndpoint: string | null }>('license.synced')

export async function getLicense(deps: Pick<LicenseDeps, 'siteSettings'>): Promise<InstanceLicense> {
  return toInstanceLicense(await deps.siteSettings.get('cloud_registration'))
}

export async function getLicenseCertificateImage(
  deps: Pick<LicenseDeps, 'siteSettings' | 'licensing'>,
  now = Date.now(),
): Promise<LicenseCertificateImage | null> {
  const stored = await deps.siteSettings.getMany([
    'cloud_registration',
    'cloud_registration_key',
    'license_certificate_image',
  ])
  const ref = stored.cloud_registration?.license?.certificateImage
  if (!ref) return null
  const cached = stored.license_certificate_image ?? null
  if (cached && cached.sha256 === ref.sha256) return cached
  const key = stored.cloud_registration_key
  if (!key) return cached
  try {
    return (await refreshCertificateImage(deps, key, ref, now, cached)) ?? cached
  } catch (error) {
    if (cached) return cached
    throw error
  }
}

async function refreshCertificateImage(
  deps: Pick<LicenseDeps, 'siteSettings' | 'licensing'>,
  key: CloudRegistrationKey,
  ref: CloudCertificateImageRef,
  now: number,
  cached?: LicenseCertificateImage | null,
): Promise<LicenseCertificateImage | null> {
  const existing = cached === undefined ? await deps.siteSettings.get('license_certificate_image') : cached
  if (existing && existing.sha256 === ref.sha256) return existing
  const result = await deps.licensing.cloud.fetchCertificateImage(key, ref.url, existing?.sha256)
  if (result.status === 'not-modified') return existing ?? null
  const next: LicenseCertificateImage = { sha256: result.sha256 ?? ref.sha256, svg: result.svg }
  await deps.siteSettings.set('license_certificate_image', next, now)
  return next
}

export async function syncLicense(deps: LicenseDeps, now = Date.now()): Promise<InstanceLicense> {
  const { licensing } = deps
  const { registration, key } = await registeredKey(deps, licensing.cloud, now)
  const synced = await withRegistration(deps, licensing, key, registration, now, () =>
    licensing.cloud.sync(key, { instanceUrl: licensing.instanceUrl, version: licensing.version }),
  )
  await saveRegistration(deps, { ...synced, rules: synced.rules?.certificate ?? null, syncedAt: now }, now)
  if (synced.license?.certificateImage) {
    await refreshCertificateImage(deps, key, synced.license.certificateImage, now).catch((error) => {
      console.warn(
        JSON.stringify({
          event: 'license.certificate_image.sync_failed',
          errorClass: error instanceof Error ? error.name : 'UnknownError',
          message: error instanceof Error ? error.message : String(error),
        }),
      )
    })
  } else {
    await deps.siteSettings.delete(['license_certificate_image'], now)
  }
  const service = synced.services.find((item) => item.key === HOSTED_DOWNLOAD_SERVICE)
  await deps.events.publish(licenseSynced({ hostedDownloadEndpoint: service?.endpoint ?? null }))
  const failure = (await deps.siteSettings.get('cloud_registration'))?.hostedFailure
  if (failure) throw hostedFailureError(failure)
  return getLicense(deps)
}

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

export async function noteHostedRefusal(
  deps: Pick<LicenseDeps, 'siteSettings'>,
  refusal: HostedRefusal | null,
  now: number,
): Promise<void> {
  const current = await deps.siteSettings.get('cloud_registration')
  if ((current?.hostedRefusal ?? null) === refusal) return
  await saveRegistration(deps, { hostedRefusal: refusal }, now)
}

export interface HostedFailureRecord {
  reason: HostedFailure
  message: string
}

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

function hostedFailureError({ reason, message }: HostedFailureRecord): Error {
  if (reason === 'cloud-unavailable') return new CloudUnavailableError(message)
  if (reason === 'cloud-unauthorized') return new CloudUnauthorizedError(message)
  if (reason === 'instance-claimed') return new CloudRefusedError('instance-claimed', message)
  return new Error(message)
}

type RecordingDeps = LicenseDeps & { jobsRepo: JobsRepo }

export async function createLicenseSync(deps: RecordingDeps, now = Date.now()): Promise<LicenseSync> {
  const license = await syncLicense(deps, now)
  const job = await recordFinishedJob<Record<string, never>, InstanceLicense>(
    deps,
    { kind: 'license_sync', payload: {}, status: 'succeeded', result: license },
    now,
  )
  return toLicenseSync(job)
}

export async function getLicenseSync(deps: Pick<RecordingDeps, 'jobsRepo'>, id: string): Promise<LicenseSync | null> {
  const job = await readJob<Record<string, never>, InstanceLicense>(deps, 'license_sync', id)
  return job ? toLicenseSync(job) : null
}

function toLicenseSync(job: Job<unknown, unknown, InstanceLicense>): LicenseSync {
  return {
    id: job.id,
    syncedAt: new Date(job.finishedAt ?? job.createdAt).toISOString(),
    license: job.result as InstanceLicense,
  }
}

export async function getClaim(
  deps: Pick<RecordingDeps, 'jobsRepo'>,
  id: string,
  now = Date.now(),
): Promise<InstanceClaim | null> {
  const job = await readJob<Record<string, never>, InstanceClaim>(deps, 'license_claim', id)
  const claim = job?.result
  return claim && Date.parse(claim.expiresAt) > now ? claim : null
}

export async function startClaim(deps: RecordingDeps, now = Date.now()): Promise<InstanceClaim> {
  const { licensing } = deps
  const { registration, key } = await registeredKey(deps, licensing.cloud, now)
  try {
    const started = await withRegistration(deps, licensing, key, registration, now, () => licensing.cloud.claim(key))
    const id = generateUuidV7(now)
    const claim: InstanceClaim = {
      id,
      userCode: started.userCode,
      verificationUri: started.verificationUri,
      verificationUriComplete: started.verificationUriComplete,
      expiresAt: new Date(now + started.expiresIn * 1000).toISOString(),
    }
    await recordFinishedJob(deps, { id, kind: 'license_claim', payload: {}, status: 'succeeded', result: claim }, now)
    return claim
  } catch (error) {
    if (error instanceof CloudRefusedError && error.reason === 'instance-claimed') {
      await syncLicense(deps, now).catch(() => undefined)
    }
    throw error
  }
}

const UNREGISTERED: CloudRegistration = {
  instanceId: null,
  rules: null,
  license: null,
  account: null,
  services: [],
  links: null,
  hostedRefusal: null,
  syncedAt: null,
}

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

async function saveRegistration(
  deps: Pick<LicenseDeps, 'siteSettings'>,
  patch: Partial<CloudRegistration>,
  now: number,
) {
  const current = (await deps.siteSettings.get('cloud_registration')) ?? UNREGISTERED
  await deps.siteSettings.set('cloud_registration', { ...current, ...patch }, now)
}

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
