import { jfCustomListItems, jfCustomLists, jfMediaItems } from '@server/db/schema'
import { and, asc, count, eq, isNull } from 'drizzle-orm'
import type { CollectionRecord, CollectionsRepo } from '../ports'
import { toCatalogEntries } from './catalog-entries'
import { type Db, liveItem } from './jf'

/** The collections (BoxSets) of airfin-core's `jf_custom_lists`, which Jellyfin clients list too. */
export function createCollectionsRepo(db: Db): CollectionsRepo {
  const entriesOf = async (listId: string, limit?: number) => {
    const query = db
      .select({ item: jfMediaItems })
      .from(jfCustomListItems)
      .innerJoin(jfMediaItems, eq(jfMediaItems.id, jfCustomListItems.itemId))
      .where(and(eq(jfCustomListItems.listId, listId), isNull(jfCustomListItems.deletedAt), liveItem))
      .orderBy(asc(jfCustomListItems.position))
    const rows = limit ? await query.limit(limit) : await query
    return toCatalogEntries(
      db,
      rows.map((row) => row.item),
    )
  }

  return {
    async list() {
      const lists = await db
        .select()
        .from(jfCustomLists)
        .where(and(eq(jfCustomLists.kind, 'BoxSet'), isNull(jfCustomLists.deletedAt)))
        .orderBy(asc(jfCustomLists.name))
      const counts = new Map(
        (
          await db
            .select({ listId: jfCustomListItems.listId, value: count() })
            .from(jfCustomListItems)
            .innerJoin(jfCustomLists, eq(jfCustomLists.id, jfCustomListItems.listId))
            .where(
              and(
                eq(jfCustomLists.kind, 'BoxSet'),
                isNull(jfCustomLists.deletedAt),
                isNull(jfCustomListItems.deletedAt),
              ),
            )
            .groupBy(jfCustomListItems.listId)
        ).map((row) => [row.listId, row.value]),
      )
      return Promise.all(
        lists.map(async (list) => ({
          ...toRecord(list),
          itemCount: counts.get(list.id) ?? 0,
          firstEntries: await entriesOf(list.id, 4),
        })),
      )
    },

    async get(id) {
      const [list] = await db
        .select()
        .from(jfCustomLists)
        .where(and(eq(jfCustomLists.id, id), eq(jfCustomLists.kind, 'BoxSet'), isNull(jfCustomLists.deletedAt)))
        .limit(1)
      return list ? { ...toRecord(list), entries: await entriesOf(list.id) } : null
    },

    async findByTmdbCollection(tmdbCollectionId) {
      const [list] = await db
        .select()
        .from(jfCustomLists)
        .where(
          and(
            eq(jfCustomLists.kind, 'BoxSet'),
            eq(jfCustomLists.tmdbCollectionId, tmdbCollectionId),
            isNull(jfCustomLists.deletedAt),
          ),
        )
        .limit(1)
      return list ? toRecord(list) : null
    },
  }
}

function toRecord(row: typeof jfCustomLists.$inferSelect): CollectionRecord {
  return {
    id: row.id,
    name: row.name,
    overview: row.details.overview ?? null,
    source: row.source,
    tmdbCollectionId: row.tmdbCollectionId,
    posterPath: row.details.posterPath ?? null,
    backdropPath: row.details.backdropPath ?? null,
  }
}
