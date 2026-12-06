// A synced playlist (ADR 0024) is a subscription whose source is a playlist of a member's music
// connector and whose list is the member's list of its songs. How it shows (its cover, owner and
// song count) is what the connector's last sync read of the service's playlists.

import type { ConnectorRecord, SubscriptionRecord } from '@server/modules/subscriptions'
import type { ConnectorPlaylist } from '@shared/types'
import type { Deps } from './deps'

export interface SyncedPlaylist extends ConnectorPlaylist {
  subscription: SubscriptionRecord
  /** The music service (`netease`). */
  provider: string
}

/** A playlist subscription's key: `<service>:<playlist id on the service>`. */
export function playlistKey(service: string, externalId: string): string {
  return `${service}:${externalId}`
}

/** The playlist's id on its service, from its subscription's key. */
export function playlistExternalId(sourceKey: string): string {
  return sourceKey.slice(sourceKey.indexOf(':') + 1)
}

/** A playlist subscription as it shows, from the playlists its connector read last. */
export function syncedPlaylist(
  subscription: SubscriptionRecord,
  connector: ConnectorRecord | undefined,
): SyncedPlaylist {
  const externalId = playlistExternalId(subscription.sourceKey)
  const listed = connector?.playlists.find((playlist) => playlist.externalId === externalId)
  return {
    // Its id among the connector's playlists; the subscription's once the connector no longer lists it.
    id: listed?.id ?? subscription.id,
    externalId,
    title: listed?.title ?? subscription.title ?? externalId,
    description: listed?.description ?? null,
    coverUrl: listed?.coverUrl ?? null,
    ownerName: listed?.ownerName ?? null,
    trackCount: listed?.trackCount ?? 0,
    remoteUpdatedAt: listed?.remoteUpdatedAt ?? null,
    subscription,
    provider: connector?.kind ?? subscription.sourceKey.slice(0, subscription.sourceKey.indexOf(':')),
  }
}

/** The member's synced playlists. */
export async function listSyncedPlaylists(deps: Deps, userId: string): Promise<SyncedPlaylist[]> {
  const [subscriptions, connectors] = await Promise.all([
    deps.subscriptionsRepo.listForUser(userId, ['playlist']),
    deps.connectorsRepo.list(userId),
  ])
  const byId = new Map(connectors.map((connector) => [connector.id, connector]))
  return subscriptions.map((subscription) =>
    syncedPlaylist(subscription, subscription.connectorId ? byId.get(subscription.connectorId) : undefined),
  )
}

/** The synced playlist a member's list is; null for a list that is not one of theirs. */
export async function syncedPlaylistOfList(deps: Deps, userId: string, listId: string): Promise<SyncedPlaylist | null> {
  const subscription = await deps.subscriptionsRepo.findByList(listId)
  if (!subscription || subscription.userId !== userId || subscription.source !== 'playlist') return null
  const connector = subscription.connectorId ? await deps.connectorsRepo.get(userId, subscription.connectorId) : null
  return syncedPlaylist(subscription, connector ?? undefined)
}
