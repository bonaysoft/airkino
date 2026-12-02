// Trakt sync: the watchlist, the member's own lists and series in progress become saved titles,
// and what they watched (films, and series with every aired episode) becomes watched. Tokens are
// stored encrypted with the connector credentials secret and refreshed shortly before they expire.

import { decryptConnectorPayload, encryptConnectorPayload } from '@server/domain/connector-credentials'
import type { Env } from '@server/env'
import type { ImportPolicy, LibraryImportSyncResult } from '@shared/types'
import type { Deps } from './deps'
import { applyImport, type ImportedTitle } from './imports'
import type { ConnectorRecord, TraktGateway, TraktTokens } from './ports'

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

export async function syncTraktConnector(
  deps: Deps,
  env: Env,
  connector: ConnectorRecord,
  policy: ImportPolicy,
): Promise<LibraryImportSyncResult> {
  const trakt = requireTrakt(deps)
  if (!connector.credentialsEncrypted) throw new Error('Trakt session expired.')
  const tokens = await freshTokens(deps, env, trakt, connector)
  const library = await trakt.library(tokens.accessToken)
  const titles: ImportedTitle[] = [
    ...[...library.watchlist, ...library.inProgress, ...library.lists.flatMap((list) => list.items)].map(
      (item): ImportedTitle => ({ kind: item.kind, tmdbId: item.tmdbId, status: 'saved', at: item.at }),
    ),
    ...library.watched.map((item): ImportedTitle => ({ ...item, status: 'watched' })),
  ]
  const outcome = await applyImport(deps, env, connector.userId, { connectorId: connector.id }, titles, policy, {
    prune: true,
  })
  return {
    capability: 'library.import',
    scanned: outcome.titles,
    imported: outcome.added,
    saved: outcome.saved,
    watched: outcome.watched,
    unmatched: 0,
    requested: outcome.requested,
    excluded: outcome.excluded,
  }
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
