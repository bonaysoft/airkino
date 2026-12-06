// Trakt, a connected account: the watchlist, the member's own lists and series in progress are
// saved titles, and what they watched (films, and series with every aired episode) is watched.
// Tokens are stored encrypted with the connector credentials secret and refreshed shortly before
// they expire.

import { decryptConnectorPayload, encryptConnectorPayload } from '@server/domain/connector-credentials'
import type { Env } from '@server/env'
import type { TmdbTitleRef } from '@server/modules/metadata'
import type { ConnectorRecord, ImportedStatus } from '@server/modules/subscriptions'
import type { Deps } from './deps'
import type { TraktGateway, TraktTokens } from './ports'

const REFRESH_MARGIN_MS = 10 * 60_000

export class TraktNotConfiguredError extends Error {
  constructor() {
    super('This instance has no Trakt app. An administrator sets it in Admin › Instance.')
  }
}

export function requireTrakt(deps: Deps): TraktGateway {
  if (!deps.trakt) throw new TraktNotConfiguredError()
  return deps.trakt
}

/** The titles a Trakt account lists, saved or watched, with when it says they were. */
export async function readTraktTitles(
  deps: Deps,
  env: Env,
  connector: ConnectorRecord,
): Promise<Array<TmdbTitleRef & { status: ImportedStatus; at: string | null }>> {
  const trakt = requireTrakt(deps)
  if (!connector.credentialsEncrypted) throw new Error('Trakt session expired.')
  const tokens = await freshTokens(deps, env, trakt, connector)
  const library = await trakt.library(tokens.accessToken)
  return [
    ...[...library.watchlist, ...library.inProgress, ...library.lists.flatMap((list) => list.items)].map((item) => ({
      kind: item.kind,
      tmdbId: item.tmdbId,
      status: 'saved' as const,
      at: item.at,
    })),
    ...library.watched.map((item) => ({ ...item, status: 'watched' as const })),
  ]
}

async function freshTokens(
  deps: Deps,
  env: Env,
  trakt: TraktGateway,
  connector: ConnectorRecord,
): Promise<TraktTokens> {
  const tokens = (await decryptConnectorPayload(
    env.connectorCredentialsSecret,
    connector.credentialsEncrypted as string,
  )) as TraktTokens
  if (Date.parse(tokens.expiresAt) - Date.now() > REFRESH_MARGIN_MS) return tokens
  const refreshed = await trakt.refresh(tokens.refreshToken)
  await deps.connectorsRepo.updateCredentials(
    connector.id,
    await encryptConnectorPayload(env.connectorCredentialsSecret, refreshed),
  )
  return refreshed
}
