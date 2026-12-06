import { jfCustomListItems, jfCustomLists, jfMediaItems } from '@server/db/schema'
import { generateId } from '@tftt/airfin-core'
import { and, asc, desc, eq, inArray, isNull, or } from 'drizzle-orm'
import type { PlaylistEntryRecord, PlaylistRecord, PlaylistsRepo } from '../ports'
import { toCatalogEntries } from './catalog-entries'
import { CHUNK, type Db, iso, itemByTmdbId, liveItem } from './jf'

type ListRow = typeof jfCustomLists.$inferSelect

// D1 limits a statement to 100 bound parameters; an entry row binds seven.
const INSERT_CHUNK = 12

const liveList = isNull(jfCustomLists.deletedAt)
const liveEntry = isNull(jfCustomListItems.deletedAt)

/**
 * Playlists in airfin-core's `jf_custom_lists` (kind Playlist), the same rows the built-in
 * Jellyfin server's /Playlists endpoints read and write, so every client sees one list.
 */
export function createPlaylistsRepo(db: Db): PlaylistsRepo {
  const entriesOf = async (listIds: string[]) => {
    const rows: Array<{ listId: string; entryId: string; item: typeof jfMediaItems.$inferSelect }> = []
    for (let start = 0; start < listIds.length; start += CHUNK) {
      rows.push(
        ...(await db
          .select({ listId: jfCustomListItems.listId, entryId: jfCustomListItems.id, item: jfMediaItems })
          .from(jfCustomListItems)
          .innerJoin(jfMediaItems, eq(jfMediaItems.id, jfCustomListItems.itemId))
          .where(and(inArray(jfCustomListItems.listId, listIds.slice(start, start + CHUNK)), liveEntry, liveItem))
          .orderBy(asc(jfCustomListItems.position), asc(jfCustomListItems.createdAt))),
      )
    }
    const items = await toCatalogEntries(
      db,
      rows.map((row) => row.item),
    )
    const byList = new Map<string, PlaylistEntryRecord[]>()
    rows.forEach((row, index) => {
      const entries = byList.get(row.listId) ?? []
      entries.push({ entryId: row.entryId, item: items[index] as PlaylistEntryRecord['item'] })
      byList.set(row.listId, entries)
    })
    return byList
  }

  const touch = (id: string) => db.update(jfCustomLists).set({ updatedAt: Date.now() }).where(eq(jfCustomLists.id, id))

  const nextPosition = async (id: string) => {
    const [last] = await db
      .select({ position: jfCustomListItems.position })
      .from(jfCustomListItems)
      .where(and(eq(jfCustomListItems.listId, id), liveEntry))
      .orderBy(desc(jfCustomListItems.position))
      .limit(1)
    return last ? last.position + 1 : 0
  }

  const insertEntries = async (id: string, itemIds: string[], from: number) => {
    const now = Date.now()
    const rows = itemIds.map((itemId, index) => ({
      id: generateId(),
      listId: id,
      itemId,
      position: from + index,
      createdAt: now,
      updatedAt: now,
    }))
    for (let start = 0; start < rows.length; start += INSERT_CHUNK) {
      await db.insert(jfCustomListItems).values(rows.slice(start, start + INSERT_CHUNK))
    }
  }

  return {
    async listVisible(userId) {
      const lists = await db
        .select()
        .from(jfCustomLists)
        .where(
          and(
            eq(jfCustomLists.kind, 'Playlist'),
            or(eq(jfCustomLists.ownerUserId, userId), isNull(jfCustomLists.ownerUserId)),
            liveList,
          ),
        )
        .orderBy(desc(jfCustomLists.updatedAt))
      const entries = await entriesOf(lists.map((list) => list.id))
      return lists.map((list) => ({ ...toRecord(list), entries: entries.get(list.id) ?? [] }))
    },

    async get(id) {
      const [list] = await db
        .select()
        .from(jfCustomLists)
        .where(and(eq(jfCustomLists.id, id), eq(jfCustomLists.kind, 'Playlist'), liveList))
        .limit(1)
      if (!list) return null
      return { ...toRecord(list), entries: (await entriesOf([list.id])).get(list.id) ?? [] }
    },

    async create(input) {
      const id = generateId()
      const now = Date.now()
      const [list] = await db
        .insert(jfCustomLists)
        .values({
          id,
          kind: 'Playlist',
          ownerUserId: input.ownerUserId,
          name: input.name,
          source: 'manual',
          details: {},
          createdAt: now,
          updatedAt: now,
        })
        .returning()
      await insertEntries(id, input.itemIds, 0)
      return toRecord(list as ListRow)
    },

    async delete(id) {
      const now = Date.now()
      await db
        .update(jfCustomListItems)
        .set({ deletedAt: now })
        .where(and(eq(jfCustomListItems.listId, id), liveEntry))
      await db
        .update(jfCustomLists)
        .set({ deletedAt: now })
        .where(and(eq(jfCustomLists.id, id), eq(jfCustomLists.kind, 'Playlist'), liveList))
    },

    async append(id, itemIds) {
      await insertEntries(id, itemIds, await nextPosition(id))
      await touch(id)
    },

    async removeEntry(id, entryId) {
      const removed = await db
        .update(jfCustomListItems)
        .set({ deletedAt: Date.now() })
        .where(and(eq(jfCustomListItems.listId, id), eq(jfCustomListItems.id, entryId), liveEntry))
        .returning({ id: jfCustomListItems.id })
      if (removed.length > 0) await touch(id)
      return removed.length > 0
    },

    async reorder(id, entryIds) {
      const updates = entryIds.map((entryId, position) =>
        db
          .update(jfCustomListItems)
          .set({ position, updatedAt: Date.now() })
          .where(and(eq(jfCustomListItems.listId, id), eq(jfCustomListItems.id, entryId))),
      )
      const [first, ...rest] = [...updates, touch(id)]
      await db.batch([first as NonNullable<typeof first>, ...rest])
    },

    async findTitleItems(title) {
      if (title.kind === 'movie') {
        const id = await itemByTmdbId(db, 'movie', title.tmdbId)
        return id ? [id] : []
      }
      const series = await itemByTmdbId(db, 'tv', title.tmdbId)
      if (!series) return []
      const episodes = await db
        .select({ id: jfMediaItems.id })
        .from(jfMediaItems)
        .where(
          and(
            eq(jfMediaItems.type, 'Episode'),
            eq(jfMediaItems.rootId, series),
            liveItem,
            ...(title.kind === 'episode'
              ? [
                  eq(jfMediaItems.parentIndexNumber, title.seasonNumber),
                  eq(jfMediaItems.indexNumber, title.episodeNumber),
                ]
              : []),
          ),
        )
        .orderBy(asc(jfMediaItems.parentIndexNumber), asc(jfMediaItems.indexNumber))
      return episodes.map((row) => row.id)
    },
  }
}

function toRecord(row: ListRow): PlaylistRecord {
  return {
    id: row.id,
    name: row.name,
    ownerUserId: row.ownerUserId,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  }
}
