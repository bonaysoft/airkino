/** Admin › Instance: settings an administrator keeps for the whole instance. */
export interface InstanceSettings {
  /** The origin people reach the instance at; `environment` when PUBLIC_APP_ORIGIN fixes it. */
  site: { origin: string | null; source: 'environment' | 'setting' | null }
  /** `available` when the Email Service binding is attached; mail goes out once `from` is set. */
  mail: { available: boolean; from: string | null }
  /** The instance's Trakt app; the client secret is never returned. */
  trakt: { clientId: string | null; configured: boolean }
  musicAutoTagging: boolean
  stremioLiveStreamLimit: number
  /** The enabled downloaders, first choice first, that automatic downloads go to (ADR 0014). */
  downloaderOrder: string[]
  /** Minutes a download may stay paused before it is canceled. */
  pauseLimitMinutes: number
}

/** A merge patch for Admin › Instance: a field left out is kept, null clears it. */
export interface InstanceSettingsPatch {
  siteOrigin?: string
  mailFrom?: string | null
  trakt?: { clientId: string; clientSecret?: string } | null
  musicAutoTagging?: boolean
  stremioLiveStreamLimit?: number
  downloaderOrder?: string[]
  pauseLimitMinutes?: number
}
