// Every setting the instance keeps, by key. A site setting is one row of `site_settings` and a
// member's setting one row of `user_settings`; the value is JSON of the type given here, and the
// server checks it against the schema on the way in and on the way out.
import { z } from 'zod'
import { type FulfilmentRules, fulfilmentRulesSchema } from './fulfilment-rules'
import { INTERFACE_LANGUAGES, type InterfaceLanguage } from './types/identity'
import {
  PLAYER_KINDS,
  type PlayerKind,
  SUBTITLE_RETRY_DAYS,
  SUBTITLE_RETRY_INTERVALS,
  type SubtitlePreferences,
} from './types/library'
import {
  METADATA_LANGUAGES,
  METADATA_REFRESH_INTERVALS,
  type MetadataLanguage,
  type MetadataPreferences,
} from './types/metadata'
import { NOTIFICATION_EVENTS, type NotificationEvent } from './types/notifications'
import { HOSTED_FAILURES, HOSTED_REFUSALS, type HostedFailure, type HostedRefusal } from './types/platform'
import type { WeeklyQuotas } from './types/requests'

export const MAX_STREMIO_LIVE_STREAM_LIMIT = 20
export const MAX_PAUSE_LIMIT_MINUTES = 24 * 60

/** The instance's Trakt app, which members connect their Trakt accounts through. */
export interface TraktApp {
  clientId: string
  clientSecret: string
}

/** One cell of the notification matrix that somebody set; `target` is a channel id or `requester`. */
export interface NotificationRoute {
  event: NotificationEvent
  target: string
  enabled: boolean
}

/**
 * The cloud's dashboard pages for this instance, named by stable keys: where its account
 * manages instances, where to buy each edition of Airkino for it, and each cloud service's page.
 */
export interface CloudLinks {
  manage: string
  editions: Record<string, string>
  services: Record<string, string>
}

/** The cloud account an instance belongs to. */
export interface CloudAccount {
  id: string
  name: string
}

/** A cloud service the instance's account may use, with its effective limits; a missing limit is unlimited. */
export interface CloudService {
  key: string
  endpoint: string
  limits: Record<string, number>
}

/** A license as the cloud's license sync returns it. It names the edition and unlocks features; it no longer grants cloud services. */
export interface CloudLicense {
  id: string
  edition: string
  status: string
  entitlements: string[]
  limits: Record<string, number>
  refreshAfter?: string
  /** The cloud's signed statement of the license, for offline feature checks; it authenticates nothing. */
  certificate?: string
}

/** What the last sync with the cloud returned for this instance (ADR 0011). */
export interface CloudRegistration {
  /** The cloud's id for the instance; null until it has registered. */
  instanceId: string | null
  /** The license the last sync returned; null for an instance without one. */
  license: CloudLicense | null
  /** The account the last sync said the instance belongs to; null while unclaimed. */
  account: CloudAccount | null
  /** The cloud services the account may use, as the last sync returned them. */
  services: CloudService[]
  /** The cloud's pages for this instance, as the last sync returned them. */
  links: CloudLinks | null
  /** Why the cloud last refused the hosted-download attachment; null once it attaches. */
  hostedRefusal: HostedRefusal | null
  /** Why provisioning the hosted node last failed, other than a refusal, with the cloud's words. */
  hostedFailure?: { reason: HostedFailure; message: string } | null
  syncedAt: number | null
}

/** The Ed25519 key this instance proves itself to the cloud with. */
export interface CloudRegistrationKey {
  privateJwk: JsonWebKey
  thumbprint: string
}

export interface SiteSettingValues {
  /**
   * The secret every other secret is derived from, generated when no AIRKINO_SECRET is set. It is
   * the one secret kept in the clear: the key that seals the others cannot seal itself.
   */
  instance_secret: string
  site_origin: string
  /** The address mail is sent from. */
  mail_from: string
  trakt_app: TraktApp
  music_auto_tagging: boolean
  /** How many streams one member can have downloading for Stremio at once. */
  stremio_live_stream_limit: number
  /** Downloader ids, first choice first, for automatic downloads (ADR 0014). */
  downloader_order: string[]
  /** Minutes a download may stay paused before it is canceled. */
  pause_limit_minutes: number
  /** Until when (epoch ms) background work leaves AirMeta alone after it said it was busy. */
  metadata_busy_until: number
  /**
   * The last work the sweep of works nothing needs read, where its next run goes on; absent once
   * it reached the newest, so the next run starts again from the oldest.
   */
  item_sweep_after: { itemId: string; createdAt: number }
  fulfilment_rules: FulfilmentRules
  metadata_preferences: MetadataPreferences
  subtitle_preferences: SubtitlePreferences
  /** The API key machine translation of subtitles is called with. */
  subtitle_translation_key: string
  notification_routes: NotificationRoute[]
  cloud_registration: CloudRegistration
  cloud_registration_key: CloudRegistrationKey
}

export type SiteSettingKey = keyof SiteSettingValues

/** The site settings whose values are secrets: they are stored encrypted, never as plain JSON. */
export const SECRET_SITE_SETTING_KEYS = [
  'trakt_app',
  'subtitle_translation_key',
  'cloud_registration_key',
] as const satisfies readonly SiteSettingKey[]

const stringRecord = <T extends z.ZodType>(value: T) => z.record(z.string(), value)

export const siteSettingSchemas: { [K in SiteSettingKey]: z.ZodType<SiteSettingValues[K]> } = {
  instance_secret: z.string().min(1),
  site_origin: z.string().min(1),
  mail_from: z.string().min(1),
  trakt_app: z.object({ clientId: z.string().min(1), clientSecret: z.string().min(1) }),
  music_auto_tagging: z.boolean(),
  stremio_live_stream_limit: z.number().int().min(1).max(MAX_STREMIO_LIVE_STREAM_LIMIT),
  downloader_order: z.array(z.string()),
  pause_limit_minutes: z.number().int().min(1).max(MAX_PAUSE_LIMIT_MINUTES),
  metadata_busy_until: z.number().int(),
  item_sweep_after: z.object({ itemId: z.string().min(1), createdAt: z.number().int() }),
  fulfilment_rules: fulfilmentRulesSchema,
  metadata_preferences: z.object({
    language: z.enum(METADATA_LANGUAGES).nullable(),
    localizedArtwork: z.boolean(),
    refreshInterval: z.enum(METADATA_REFRESH_INTERVALS),
    lastRefreshedAt: z.string().nullable(),
    refreshRequestedAt: z.string().nullable(),
  }),
  subtitle_preferences: z.object({
    primaryLanguage: z.enum(['zh-Hans', 'zh-Hant']),
    fallbackLanguage: z.enum(['zh-Hans', 'zh-Hant']).nullable(),
    extraLanguage: z.enum(['en']).nullable(),
    preferBilingual: z.boolean(),
    embeddedCounts: z.boolean(),
    retryInterval: z.enum(SUBTITLE_RETRY_INTERVALS),
    retryDays: z.union(SUBTITLE_RETRY_DAYS.map((days) => z.literal(days))),
    autoSync: z.boolean(),
    translation: z.object({
      enabled: z.boolean(),
      baseUrl: z.string().nullable(),
      model: z.string(),
      keyHint: z.string().nullable(),
    }),
  }),
  subtitle_translation_key: z.string().min(1),
  notification_routes: z.array(
    z.object({ event: z.enum(NOTIFICATION_EVENTS), target: z.string().min(1), enabled: z.boolean() }),
  ),
  cloud_registration: z.object({
    instanceId: z.string().nullable(),
    license: z
      .object({
        id: z.string(),
        edition: z.string(),
        status: z.string(),
        entitlements: z.array(z.string()),
        limits: stringRecord(z.number()),
        refreshAfter: z.string().optional(),
        certificate: z.string().optional(),
      })
      .nullable(),
    account: z.object({ id: z.string(), name: z.string() }).nullable(),
    services: z.array(z.object({ key: z.string(), endpoint: z.string(), limits: stringRecord(z.number()) })),
    links: z
      .object({ manage: z.string(), editions: stringRecord(z.string()), services: stringRecord(z.string()) })
      .nullable(),
    hostedRefusal: z.enum(HOSTED_REFUSALS).nullable(),
    hostedFailure: z
      .object({ reason: z.enum(HOSTED_FAILURES), message: z.string() })
      .nullable()
      .optional(),
    syncedAt: z.number().nullable(),
  }),
  cloud_registration_key: z.object({
    privateJwk: z.custom<JsonWebKey>((value) => typeof value === 'object' && value !== null),
    thumbprint: z.string().min(1),
  }),
}

export const SITE_SETTING_KEYS = Object.keys(siteSettingSchemas) as [SiteSettingKey, ...SiteSettingKey[]]

/**
 * A member's request policy: whether their requests are approved without an administrator, and
 * how many of each kind they may make in seven days.
 */
export interface RequestPolicy {
  autoApprove: boolean
  weeklyQuotas: WeeklyQuotas
}

export interface UserSettingValues {
  /** The interface language the member chose for their account; unset follows the browser. */
  interface_language: InterfaceLanguage
  /** The member's own display language for titles; unset takes the instance's. */
  metadata_language: MetadataLanguage
  /** What Play does on a title page. */
  default_player: PlayerKind
  request_policy: RequestPolicy
}

export type UserSettingKey = keyof UserSettingValues

const weeklyQuota = z.number().int().min(0).nullable()

export const userSettingSchemas: { [K in UserSettingKey]: z.ZodType<UserSettingValues[K]> } = {
  interface_language: z.enum(INTERFACE_LANGUAGES),
  metadata_language: z.enum(METADATA_LANGUAGES),
  default_player: z.enum(PLAYER_KINDS),
  request_policy: z.object({
    autoApprove: z.boolean(),
    weeklyQuotas: z.object({ movie: weeklyQuota, tv: weeklyQuota, music: weeklyQuota, book: weeklyQuota }),
  }),
}

export const USER_SETTING_KEYS = Object.keys(userSettingSchemas) as [UserSettingKey, ...UserSettingKey[]]
