import type { RuntimeSettings } from '@server/env'

// The API suite calls app.fetch directly, past the Worker entry that resolves the secrets and the
// Admin › Instance settings, so vitest.config.ts binds them; this types those bindings.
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
