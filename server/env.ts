// Bindings + normal deployment vars are generated from wrangler.toml and
// .dev.vars.example. The values below are optional at the runtime edge.
export type Env = Cloudflare.Env & {
  DOWNLOAD_RESOURCE_REF_SECRET?: string
  /** The authorization server whose DPoP access tokens Agents present; unset, Agents are refused. */
  OIDC_ISSUER?: string
  /** Resend API key for password-reset mail; unset, password reset goes through the administrator. */
  RESEND_API_KEY?: string
  /** The sender for password-reset mail, such as `Airkino <no-reply@example.com>`. */
  MAIL_FROM?: string
  /** Tests only: where AirMeta stands in. Deployments always read the built-in AirMeta origin. */
  AIRMETA_ORIGIN?: string
  /** The instance's Trakt app (trakt.tv/oauth/applications); unset, members cannot connect Trakt. */
  TRAKT_CLIENT_ID?: string
  TRAKT_CLIENT_SECRET?: string
  /** How many streams one user can have downloading for Stremio at once; 2 when unset. */
  STREMIO_LIVE_STREAM_LIMIT?: string
  /** Where Admin › Licence links to buy Airkino Pro; unset, only a licence code can be entered. */
  PRO_PURCHASE_URL?: string
  /** Where the hosted-download card links to buy traffic; unset, the card offers no purchase. */
  HOSTED_DOWNLOAD_PURCHASE_URL?: string
}
