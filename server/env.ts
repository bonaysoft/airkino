type OptionalVars = 'PUBLIC_APP_ORIGIN' | 'AIRKINO_SECRET' | 'EMAIL'

export type RawEnv = Omit<Cloudflare.Env, OptionalVars> & {
  PUBLIC_APP_ORIGIN?: string
  AIRKINO_SECRET?: string
  AIRMETA_ORIGIN?: string
  AIRMETA_LISTING_CACHE?: string
  CLOUD_ORIGIN?: string
  EMAIL?: SendEmail
}

export interface RuntimeSettings {
  mailFrom: string | null
  trakt: { clientId: string; clientSecret: string } | null
  musicAutoTagging: boolean
  stremioLiveStreamLimit: number
  downloaderOrder: string[]
  pauseLimitMinutes: number
}

export type Env = RawEnv & {
  authSecret: string
  connectorCredentialsSecret: string
  downloadResourceRefSecret: string
  siteOriginSource?: 'environment' | 'setting' | 'request'
  settings: RuntimeSettings
}
