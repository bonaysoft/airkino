// Members' lists of songs in airfin-core's `jf_custom_lists` (kind Playlist), the rows the built-in
// Jellyfin server's playlists are: a member's liked songs, and each playlist they sync from a music
// service. An entry may be a virtual item, which Jellyfin clients are not shown until it is held.
import { jfCustomListItems, jfCustomLists } from '@server/db/schema'
import type { SongsRepo } from '@server/modules/library'
import { generateId } from '@tftt/airfin-core'
import { and, asc, count, desc, eq, inArray, isNull } from 'drizzle-orm'
import { likedSongsListId } from '../domain/liked-songs'
import type { SongListsRepo } from '../ports'
import { chunks, type Db } from './jf'

// D1 limits a statement to 100 bound parameters; an entry row binds six.
const INSERT_CHUNK = 15
const LIKED_SONGS = 'Liked songs'

const liveList = isNull(jfCustomLists.deletedAt)
const liveEntry = isNull(jfCustomListItems.deletedAt)
const listColumns = {
  id: jfCustomLists.id,
  name: jfCustomLists.name,
  createdAt: jfCustomLists.createdAt,
  updatedAt: jfCustomLists.updatedAt,
}

export function createSongListsRepo(db: Db, songs: SongsRepo): SongListsRepo {
  const touch = (id: string, now: number) =>
    db.update(jfCustomLists).set({ updatedAt: now }).where(eq(jfCustomLists.id, id))

  const nextPosition = async (id: string) => {
    const [last] = await db
      .select({ position: jfCustomListItems.position })
      .from(jfCustomListItems)
      .where(and(eq(jfCustomListItems.listId, id), liveEntry))
      .orderBy(desc(jfCustomListItems.position))
      .limit(1)
    return last ? last.position + 1 : 0
  }

  const insert = async (listId: string, itemIds: readonly string[], from: number, now: number) => {
    const rows = itemIds.map((itemId, index) => ({
      id: generateId(),
      listId,
      itemId,
      position: from + index,
      createdAt: now,
      updatedAt: now,
    }))
    for (const chunk of chunks(rows, INSERT_CHUNK)) await db.insert(jfCustomListItems).values(chunk)
  }

  const get = async (userId: string, id: string) => {
    const [list] = await db
      .select(listColumns)
      .from(jfCustomLists)
      .where(
        and(
          eq(jfCustomLists.id, id),
          eq(jfCustomLists.kind, 'Playlist'),
          eq(jfCustomLists.ownerUserId, userId),
          liveList,
        ),
      )
      .limit(1)
    return list ?? null
  }

  return {
    async likedSongs(userId) {
      const id = await likedSongsListId(userId)
      const found = await get(userId, id)
      if (found) return found
      const now = Date.now()
      await db
        .insert(jfCustomLists)
        .values({
          id,
          kind: 'Playlist',
          ownerUserId: userId,
          name: LIKED_SONGS,
          source: 'manual',
          details: {},
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({ target: jfCustomLists.id, set: { deletedAt: null, updatedAt: now } })
      return { id, name: LIKED_SONGS, createdAt: now, updatedAt: now }
    },

    get,

    async list(userId) {
      return db
        .select({ ...listColumns, songCount: count(jfCustomListItems.id) })
        .from(jfCustomLists)
        .leftJoin(jfCustomListItems, and(eq(jfCustomListItems.listId, jfCustomLists.id), liveEntry))
        .where(and(eq(jfCustomLists.kind, 'Playlist'), eq(jfCustomLists.ownerUserId, userId), liveList))
        .groupBy(jfCustomLists.id)
        .orderBy(desc(jfCustomLists.createdAt))
    },

    async create(userId, name) {
      const id = generateId()
      const now = Date.now()
      await db.insert(jfCustomLists).values({
        id,
        kind: 'Playlist',
        ownerUserId: userId,
        name,
        source: 'manual',
        details: {},
        createdAt: now,
        updatedAt: now,
      })
      return { id }
    },

    async rename(id, name) {
      await db.update(jfCustomLists).set({ name, updatedAt: Date.now() }).where(eq(jfCustomLists.id, id))
    },

    async delete(id) {
      const now = Date.now()
      await db.batch([
        db
          .update(jfCustomListItems)
          .set({ deletedAt: now })
          .where(and(eq(jfCustomListItems.listId, id), liveEntry)),
        db
          .update(jfCustomLists)
          .set({ deletedAt: now, updatedAt: now })
          .where(and(eq(jfCustomLists.id, id), liveList)),
      ])
    },

    async entries(listId) {
      const rows = await db
        .select({
          entryId: jfCustomListItems.id,
          itemId: jfCustomListItems.itemId,
          addedAt: jfCustomListItems.createdAt,
        })
        .from(jfCustomListItems)
        .where(and(eq(jfCustomListItems.listId, listId), liveEntry))
        .orderBy(asc(jfCustomListItems.position), asc(jfCustomListItems.createdAt))
      const loaded = new Map((await songs.list(rows.map((row) => row.itemId))).map((song) => [song.id, song]))
      return rows.flatMap((row) => {
        const song = loaded.get(row.itemId)
        return song ? [{ entryId: row.entryId, song, addedAt: row.addedAt }] : []
      })
    },

    async add(listId, itemId) {
      const [present] = await db
        .select({ id: jfCustomListItems.id })
        .from(jfCustomListItems)
        .where(and(eq(jfCustomListItems.listId, listId), eq(jfCustomListItems.itemId, itemId), liveEntry))
        .limit(1)
      if (present) return
      const now = Date.now()
      await insert(listId, [itemId], await nextPosition(listId), now)
      await touch(listId, now)
    },

    async remove(listId, itemId) {
      const now = Date.now()
      const removed = await db
        .update(jfCustomListItems)
        .set({ deletedAt: now, updatedAt: now })
        .where(and(eq(jfCustomListItems.listId, listId), eq(jfCustomListItems.itemId, itemId), liveEntry))
        .returning({ id: jfCustomListItems.id })
      if (removed.length > 0) await touch(listId, now)
      return removed.length > 0
    },

    async replace(listId, itemIds) {
      const now = Date.now()
      await db
        .update(jfCustomListItems)
        .set({ deletedAt: now, updatedAt: now })
        .where(and(eq(jfCustomListItems.listId, listId), liveEntry))
      await insert(listId, itemIds, 0, now)
      await touch(listId, now)
    },

    async has(listId, itemIds) {
      const found = new Set<string>()
      for (const chunk of chunks([...new Set(itemIds)])) {
        const rows = await db
          .select({ itemId: jfCustomListItems.itemId })
          .from(jfCustomListItems)
          .where(and(eq(jfCustomListItems.listId, listId), inArray(jfCustomListItems.itemId, chunk), liveEntry))
        for (const row of rows) found.add(row.itemId)
      }
      return found
    },
  }
}
