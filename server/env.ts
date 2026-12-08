import type { StorageRouting } from '@shared/types/storage'

type OptionalVars = 'PUBLIC_APP_ORIGIN' | 'INSTANCE_SECRET' | 'EMAIL'

export type RawEnv = Omit<Cloudflare.Env, OptionalVars> & {
  PUBLIC_APP_ORIGIN?: string
  INSTANCE_SECRET?: string
  AIRMETA_ORIGIN?: string
  AIRMETA_LISTING_CACHE?: string
  CLOUD_ORIGIN?: string
  RELEASES_API_URL?: string
  APP_VERSION?: string
  EMAIL?: SendEmail
}

export interface RuntimeSettings {
  mailFrom: string | null
  trakt: { clientId: string; clientSecret: string } | null
  musicAutoTagging: boolean
  stremioLiveStreamLimit: number
  downloaderOrder: string[]
  storageRouting: StorageRouting
  pauseLimitMinutes: number
}

export type Env = RawEnv & {
  authSecret: string
  connectorCredentialsSecret: string
  downloadResourceRefSecret: string
  siteOriginSource?: 'environment' | 'setting' | 'request'
  settings: RuntimeSettings
}
