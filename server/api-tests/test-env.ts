import type { RuntimeSettings } from '@server/env'

declare global {
  namespace Cloudflare {
    interface Env {
      authSecret: string
      connectorCredentialsSecret: string
      downloadResourceRefSecret: string
      settings: RuntimeSettings
    }
  }
}
