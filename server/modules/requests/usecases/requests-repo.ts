// Requests with their items: each row is read with the card of the item it asks for, and the
// works callers name by media key are looked up in the catalog.
import type { CatalogItemView } from '@server/modules/library'
import { bookFormatOf, releaseGrade, requestKindOf } from '../items'
import type { RequestItems, RequestRecord, RequestRow, RequestRows, RequestsRepo } from '../ports'

export function createRequestsRepo(rows: RequestRows, items: RequestItems): RequestsRepo {
  const withItems = async (found: readonly RequestRow[]): Promise<RequestRecord[]> => {
    const views = await items.views(found.map((row) => row.itemId))
    return found.map((row) => toRecord(row, views.get(row.itemId)))
  }
  const one = async (row: RequestRow | null) => (row ? ((await withItems([row]))[0] ?? null) : null)
  const itemIdsOf = async (mediaKeys: readonly string[]) => [...(await items.itemIdsOf(mediaKeys)).values()].flat()

  return {
    create: async (input) => one(await rows.create(input)),
    get: async (id) => one(await rows.get(id)),
    findOpen: async (itemId) => one(await rows.findOpen(itemId)),
    async list(input) {
      const page = await rows.list(input)
      return { items: await withItems(page.items), total: page.total }
    },
    transition: async (id, from, patch, now) => one(await rows.transition(id, from, patch, now)),
    setFulfilment: (id, patch, now) => rows.setFulfilment(id, patch, now),
    withdrawForSubscription: (subscriptionId, now) => rows.withdrawForSubscription(subscriptionId, now),
    adoptForSubscription: (subscriptionId, requestIds, now) =>
      rows.adoptForSubscription(subscriptionId, requestIds, now),
    listDue: async (now, limit) => withItems(await rows.listDue(now, limit)),
    async listForRequester(requestedByUserId, mediaKeys, options) {
      const ids = await itemIdsOf(mediaKeys)
      return ids.length > 0 ? withItems(await rows.listForRequester(requestedByUserId, ids, options)) : []
    },
    async listForItems(viewerUserId, mediaKeys) {
      const ids = await itemIdsOf(mediaKeys)
      return ids.length > 0 ? withItems(await rows.listForItems(viewerUserId, ids)) : []
    },
    async listOpenOfTypes(types) {
      return (await withItems(await rows.listOpen())).filter((request) => types.includes(request.itemType))
    },
    listByDownloads: async (downloadIds) => withItems(await rows.listByDownloads(downloadIds)),
    listWithdrawnStillFetched: (limit) => rows.listWithdrawnStillFetched(limit),
    async listMadeSince(requestedByUserId, since) {
      const made = await rows.listMadeSince(requestedByUserId, since)
      const views = await items.views(made.map((request) => request.itemId))
      return made.flatMap((request) => {
        const view = views.get(request.itemId)
        const kind = view ? requestKindOf(view.type) : null
        return kind ? [{ kind, createdAt: request.createdAt }] : []
      })
    },
    countMadeSinceByUser: (since) => rows.countMadeSinceByUser(since),
    keptItems: (itemIds) => rows.keptItems(itemIds),
    withdraw: (id, requestedByUserId, now, statuses) => rows.withdraw(id, requestedByUserId, now, statuses),
  }
}

function toRecord(row: RequestRow, item: CatalogItemView | undefined): RequestRecord {
  const kind = item ? requestKindOf(item.type) : null
  // A request's item is deleted only with it (requests.item_id cascades).
  if (!item || !kind || !item.mediaKey) throw new Error(`Request ${row.id} names an item that cannot be requested.`)
  const { download } = row
  return {
    ...row,
    itemType: item.type,
    kind,
    mediaKey: item.mediaKey,
    seasonNumber: item.seasonNumber,
    bookFormat: bookFormatOf(item.type),
    display: {
      // A song is shown with who sings it.
      title:
        item.type === 'Audio' && item.creators.length > 0 ? `${item.title} · ${item.creators.join(', ')}` : item.title,
      year: item.type === 'Audio' ? null : item.year,
      imageUrl: item.imageUrl,
    },
    download,
    downloadId: download?.id ?? null,
    downloadOwnerId: download?.userId ?? null,
    release: download?.title
      ? {
          title: download.title,
          indexerId: download.indexerId,
          grade: releaseGrade(kind, download.title),
        }
      : null,
  }
}
