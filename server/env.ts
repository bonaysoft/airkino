// Bindings are generated from wrangler.toml and .dev.vars.example. Every variable is optional:
// the generated types are overridden here so code never assumes one is set.
type OptionalVars = 'PUBLIC_APP_ORIGIN' | 'AIRKINO_SECRET' | 'EMAIL' | 'AIRMETA_NOVELS'

/** The environment as Cloudflare passes it to the Worker. */
export type RawEnv = Omit<Cloudflare.Env, OptionalVars> & {
  /**
   * The site origin; unset, it is the one saved in Admin › Instance, or else the origin of the
   * first request, which is then saved there. `resolveRuntimeEnv` fills it in.
   */
  PUBLIC_APP_ORIGIN?: string
  /**
   * The instance secret every other secret is derived from; unset, one is generated on first use
   * and kept in D1.
   */
  AIRKINO_SECRET?: string
  /** Tests only: where AirMeta stands in. Deployments always read the built-in AirMeta origin. */
  AIRMETA_ORIGIN?: string
  /** Tests only: `off` reads a stand-in AirMeta's providers on every use instead of caching them. */
  AIRMETA_LISTING_CACHE?: string
  AIRMETA_NOVELS?: Fetcher
  /** Tests only: where the cloud stands in. Deployments always use the built-in cloud origin. */
  CLOUD_ORIGIN?: string
  /** Cloudflare Email Service; mail goes out once Admin › Instance names the sender. */
  EMAIL?: SendEmail
}

/** What an administrator sets in Admin › Instance, read once per request. */
export interface RuntimeSettings {
  /** The address mail is sent from through Cloudflare Email Service; null sends no mail. */
  mailFrom: string | null
  /** The instance's Trakt app; null when members cannot connect Trakt. */
  trakt: { clientId: string; clientSecret: string } | null
  /** Stream MP3/FLAC through Airkino to add or correct standard tags. */
  musicAutoTagging: boolean
  /** How many streams one user can have downloading for Stremio at once. */
  stremioLiveStreamLimit: number
  /**
   * The administrator's order of downloaders for automatic downloads, by id (ADR 0014); empty
   * until one is saved, when the hosted downloader comes first.
   */
  downloaderOrder: string[]
  /** How long a download may stay paused before it is canceled. */
  pauseLimitMinutes: number
}

/** The environment the app runs with, after `resolveRuntimeEnv` filled in what D1 holds. */
export type Env = RawEnv & {
  /** Signs account session cookies. */
  authSecret: string
  /** Encrypts connector, storage and other credentials at rest. */
  connectorCredentialsSecret: string
  /** Signs short-lived download resource references and play tickets. */
  downloadResourceRefSecret: string
  /**
   * Where PUBLIC_APP_ORIGIN came from; `request` is this request's own origin while none is saved
   * (background work then has no origin).
   */
  siteOriginSource?: 'environment' | 'setting' | 'request'
  settings: RuntimeSettings
}
