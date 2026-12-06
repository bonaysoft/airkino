// Requests written straight into D1, for tests that need one in a state the API does not make
// (completed, or made by a follow): its item is described in the catalog first, as a request's is.
import { env } from 'cloudflare:test'
import type { CatalogItemType, LibraryCollection } from '@server/modules/library'
import { requestedItem } from '@server/modules/requests'
import { testMediaKinds } from '@server/usecases/testing/media-kinds'
import { testLibrary } from './library-fixtures'

const COLLECTIONS: Partial<Record<CatalogItemType, LibraryCollection>> = {
  Movie: 'movies',
  MusicAlbum: 'music',
  Audio: 'music',
  Book: 'books',
  AudioBook: 'books',
}

/** The catalog item a request for this work asks for, shown with this title and poster. */
export async function requestedItemId(mediaKey: string, title: string, posterUrl?: string): Promise<string> {
  const named = requestedItem(testMediaKinds.request, { mediaKey })
  const collection = named ? COLLECTIONS[named.key.type] : undefined
  if (!named || !collection) throw new Error(`No request fixture for ${mediaKey}`)
  const card = { title, ...(posterUrl ? { details: { posterPath: posterUrl } } : {}) }
  const ids = await testLibrary().libraryCatalog.describe({ collection, items: [{ key: named.key, card }] })
  return ids.at(-1) as string
}

/** A request row for an item, as the requests table keeps it. */
export function insertRequest(input: {
  id: string
  userId: string
  itemId: string
  status: 'pending' | 'approved' | 'completed' | 'rejected'
  subscriptionId?: string | null
  at?: number
}): D1PreparedStatement {
  const at = input.at ?? Date.now()
  return env.DB.prepare(
    `INSERT INTO requests (id, requested_by_user_id, item_id, status, subscription_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).bind(input.id, input.userId, input.itemId, input.status, input.subscriptionId ?? null, at, at)
}
