// The instance's secrets and the settings an administrator keeps in Admin › Instance. Every
// secret is derived from one instance secret: AIRKINO_SECRET, or one generated on first use and
// kept in D1. The site origin is PUBLIC_APP_ORIGIN, or the one saved here, which the first
// request sets until an administrator changes it.
import { parseSiteOrigin } from '@server/config'
import { decryptConnectorPayload, encryptConnectorPayload } from '@server/domain/connector-credentials'
import {
  type DerivedSecretPurpose,
  deriveSecret,
  generateInstanceSecret,
  validateInstanceSecret,
} from '@server/domain/instance-secret'
import type { RuntimeSettings } from '@server/env'
import type { InstanceSettingKey, InstanceSettingsRepo } from './ports'

type SettingsDeps = { instanceSettingsRepo: InstanceSettingsRepo }

/**
 * Where the site origin came from. `request` is the current request's own origin, used while none
 * is saved: an anonymous request never saves it, a signed-in administrator's does.
 */
export type SiteOriginSource = 'environment' | 'setting' | 'request'

export const DEFAULT_STREMIO_LIVE_STREAM_LIMIT = 2
export const MAX_STREMIO_LIVE_STREAM_LIMIT = 20
export const DEFAULT_PAUSE_LIMIT_MINUTES = 30
export const MAX_PAUSE_LIMIT_MINUTES = 24 * 60
const MAX_DOWNLOADER_ORDER = 100
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu

const ALL_KEYS: InstanceSettingKey[] = [
  'secret',
  'site_origin',
  'mail_from',
  'trakt_client_id',
  'trakt_client_secret',
  'music_auto_tagging',
  'stremio_live_stream_limit',
  'downloader_order',
  'pause_limit_minutes',
]

/** What the environment sets; trimmed, with empty values left out. */
export interface ConfiguredRuntime {
  instanceSecret?: string
  siteOrigin?: string
}

export interface InstanceSecrets {
  authSecret: string
  connectorCredentialsSecret: string
  downloadResourceRefSecret: string
}

export interface ResolvedRuntime extends InstanceSecrets {
  /** Unknown only until the first request when neither the environment nor Admin › Instance sets it. */
  siteOrigin?: string
  siteOriginSource?: SiteOriginSource
  settings: RuntimeSettings
}

export class InvalidInstanceSettingError extends Error {
  constructor(
    readonly field: string,
    message: string,
  ) {
    super(message)
    this.name = 'InvalidInstanceSettingError'
  }
}

export class SiteOriginFromEnvironmentError extends Error {
  constructor() {
    super('PUBLIC_APP_ORIGIN sets the site origin; remove it to change the origin here.')
    this.name = 'SiteOriginFromEnvironmentError'
  }
}

/** Reads every setting in one D1 query, creating the instance secret the first time it is needed. */
export async function resolveRuntime(
  deps: SettingsDeps,
  configured: ConfiguredRuntime,
  requestOrigin: string | undefined,
  now: number,
): Promise<ResolvedRuntime> {
  const stored = await deps.instanceSettingsRepo.getMany(ALL_KEYS)
  const instanceSecret =
    configured.instanceSecret ??
    stored.secret ??
    (await deps.instanceSettingsRepo.getOrInsert('secret', generateInstanceSecret(), now))
  validateInstanceSecret(instanceSecret)
  const [authSecret, connectorCredentialsSecret, downloadResourceRefSecret] = await Promise.all([
    derivedSecret(instanceSecret, 'better-auth'),
    derivedSecret(instanceSecret, 'connector-credentials'),
    derivedSecret(instanceSecret, 'download-resource-ref'),
  ])
  return {
    authSecret,
    connectorCredentialsSecret,
    downloadResourceRefSecret,
    ...(await resolveSiteOrigin(deps, configured.siteOrigin, stored.site_origin, requestOrigin, now)),
    settings: await toSettings(stored, connectorCredentialsSecret),
  }
}

/** The settings as stored now, for answering right after a change. */
export async function readSettings(deps: SettingsDeps, connectorCredentialsSecret: string) {
  const stored = await deps.instanceSettingsRepo.getMany(ALL_KEYS)
  return { siteOrigin: stored.site_origin, settings: await toSettings(stored, connectorCredentialsSecret) }
}

async function toSettings(
  stored: Partial<Record<InstanceSettingKey, string>>,
  connectorCredentialsSecret: string,
): Promise<RuntimeSettings> {
  const limit = Number(stored.stremio_live_stream_limit)
  const pauseLimit = Number(stored.pause_limit_minutes)
  const traktSecret = stored.trakt_client_secret
    ? await openTraktSecret(connectorCredentialsSecret, stored.trakt_client_secret)
    : null
  return {
    mailFrom: stored.mail_from ?? null,
    trakt:
      stored.trakt_client_id && traktSecret ? { clientId: stored.trakt_client_id, clientSecret: traktSecret } : null,
    musicAutoTagging: stored.music_auto_tagging === 'true',
    stremioLiveStreamLimit: Number.isInteger(limit) && limit >= 1 ? limit : DEFAULT_STREMIO_LIVE_STREAM_LIMIT,
    downloaderOrder: storedOrder(stored.downloader_order),
    pauseLimitMinutes: Number.isInteger(pauseLimit) && pauseLimit >= 1 ? pauseLimit : DEFAULT_PAUSE_LIMIT_MINUTES,
  }
}

function storedOrder(value: string | undefined): string[] {
  if (!value) return []
  try {
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

/**
 * A Trakt secret sealed under another instance secret (AIRKINO_SECRET changed, a restored D1)
 * leaves Trakt unconfigured until it is saved again, rather than failing every request.
 */
async function openTraktSecret(connectorCredentialsSecret: string, sealed: string): Promise<string | null> {
  try {
    return (await decryptConnectorPayload(connectorCredentialsSecret, sealed)) as string
  } catch {
    console.warn(JSON.stringify({ event: 'instance.trakt_secret.unreadable' }))
    return null
  }
}

async function resolveSiteOrigin(
  deps: SettingsDeps,
  configured: string | undefined,
  stored: string | undefined,
  requestOrigin: string | undefined,
  now: number,
): Promise<Pick<ResolvedRuntime, 'siteOrigin' | 'siteOriginSource'>> {
  if (configured) return { siteOrigin: configured, siteOriginSource: 'environment' }
  if (stored) return { siteOrigin: stored, siteOriginSource: 'setting' }
  const origin = requestOrigin ? usableOrigin(requestOrigin) : undefined
  return origin ? { siteOrigin: origin, siteOriginSource: 'request' } : {}
}

/**
 * Saves the origin an administrator is using as the site origin, when none is saved yet. Another
 * request racing it may have saved its own first; the saved one is returned.
 */
export function adoptSiteOrigin(deps: SettingsDeps, origin: string, now: number): Promise<string> {
  return deps.instanceSettingsRepo.getOrInsert('site_origin', origin, now)
}

/** A change from Admin › Instance; a field left out is kept, null clears it. */
export interface InstanceSettingsChange {
  siteOrigin?: string
  mailFrom?: string | null
  /** The Trakt app; a missing clientSecret keeps the saved one. */
  trakt?: { clientId: string; clientSecret?: string } | null
  musicAutoTagging?: boolean
  stremioLiveStreamLimit?: number
  /** Downloader ids, first choice first, for automatic downloads. */
  downloaderOrder?: string[]
  pauseLimitMinutes?: number
}

export async function updateInstanceSettings(
  deps: SettingsDeps,
  context: { connectorCredentialsSecret: string; siteOriginSource?: SiteOriginSource },
  change: InstanceSettingsChange,
  now: number,
): Promise<void> {
  const repo = deps.instanceSettingsRepo
  const writes: Array<[InstanceSettingKey, string]> = []
  const clears: InstanceSettingKey[] = []

  if (change.siteOrigin !== undefined) {
    if (context.siteOriginSource === 'environment') throw new SiteOriginFromEnvironmentError()
    const origin = usableOrigin(change.siteOrigin)
    if (!origin) {
      throw new InvalidInstanceSettingError(
        'siteOrigin',
        'The site origin must be an HTTPS origin, such as https://airkino.example, with no path.',
      )
    }
    writes.push(['site_origin', origin])
  }
  if (change.mailFrom !== undefined) {
    const from = change.mailFrom?.trim()
    if (!from) clears.push('mail_from')
    else if (!EMAIL_ADDRESS.test(from)) {
      throw new InvalidInstanceSettingError(
        'mailFrom',
        'The sender must be an email address, such as no-reply@airkino.example.',
      )
    } else writes.push(['mail_from', from])
  }
  if (change.trakt !== undefined) {
    if (change.trakt === null) clears.push('trakt_client_id', 'trakt_client_secret')
    else {
      const clientId = change.trakt.clientId.trim()
      const clientSecret = change.trakt.clientSecret?.trim()
      if (!clientId) throw new InvalidInstanceSettingError('trakt', 'The Trakt client ID is required.')
      writes.push(['trakt_client_id', clientId])
      if (clientSecret) {
        writes.push([
          'trakt_client_secret',
          await encryptConnectorPayload(context.connectorCredentialsSecret, clientSecret),
        ])
      } else if (!(await repo.getMany(['trakt_client_secret'])).trakt_client_secret) {
        throw new InvalidInstanceSettingError('trakt', 'The Trakt client secret is required.')
      }
    }
  }
  if (change.musicAutoTagging !== undefined) writes.push(['music_auto_tagging', String(change.musicAutoTagging)])
  if (change.stremioLiveStreamLimit !== undefined) {
    const limit = change.stremioLiveStreamLimit
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_STREMIO_LIVE_STREAM_LIMIT) {
      throw new InvalidInstanceSettingError(
        'stremioLiveStreamLimit',
        `The Stremio stream limit must be a whole number from 1 to ${MAX_STREMIO_LIVE_STREAM_LIMIT}.`,
      )
    }
    writes.push(['stremio_live_stream_limit', String(limit)])
  }
  if (change.downloaderOrder !== undefined) {
    const order = change.downloaderOrder
    if (
      order.length > MAX_DOWNLOADER_ORDER ||
      new Set(order).size !== order.length ||
      !order.every((id) => UUID.test(id))
    ) {
      throw new InvalidInstanceSettingError(
        'downloaderOrder',
        'The downloader order must list each downloader once, by its id.',
      )
    }
    writes.push(['downloader_order', JSON.stringify(order)])
  }
  if (change.pauseLimitMinutes !== undefined) {
    const minutes = change.pauseLimitMinutes
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_PAUSE_LIMIT_MINUTES) {
      throw new InvalidInstanceSettingError(
        'pauseLimitMinutes',
        `The pause limit must be a whole number of minutes from 1 to ${MAX_PAUSE_LIMIT_MINUTES}.`,
      )
    }
    writes.push(['pause_limit_minutes', String(minutes)])
  }

  // Everything is validated before anything is written.
  for (const [key, value] of writes) await repo.set(key, value, now)
  await repo.delete(clears)
}

const EMAIL_ADDRESS = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/

function usableOrigin(value: string): string | undefined {
  try {
    return parseSiteOrigin(value)
  } catch {
    return undefined
  }
}

// Deriving is deterministic, so each secret is derived once per isolate.
const derived = new Map<string, Promise<string>>()

function derivedSecret(instanceSecret: string, purpose: DerivedSecretPurpose): Promise<string> {
  const key = `${purpose}\u0000${instanceSecret}`
  let value = derived.get(key)
  if (!value) {
    value = deriveSecret(instanceSecret, purpose)
    derived.set(key, value)
  }
  return value
}
