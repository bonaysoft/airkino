// Reading airfin-core's catalog (the jf_ tables) by the outside ids Airkino addresses works by.
import type { createDb } from '@server/db/client'
import { jfMediaItemExternalIds, jfMediaItems } from '@server/db/schema'
import { and, Column, eq, getTableName, inArray, is, isNull, type SQL, sql } from 'drizzle-orm'
import { PROVIDERS } from '../domain/item-keys'

export type Db = ReturnType<typeof createDb>

/** D1 limits a statement to 100 bound parameters. */
export const CHUNK = 80

export function chunks<T>(values: readonly T[], size = CHUNK): T[][] {
  const out: T[][] = []
  for (let start = 0; start < values.length; start += size) out.push(values.slice(start, start + size))
  return out
}

/** A live item: not a tombstone. */
export const liveItem = isNull(jfMediaItems.deletedAt)

/**
 * A column with its table always named: drizzle leaves the table out of a single-table select,
 * where a bare `id` inside a subquery would name the subquery's own row instead.
 */
function qualified(column: Column | SQL): SQL {
  if (!is(column, Column)) return sql`${column}`
  return sql`${sql.identifier(getTableName(column.table))}.${sql.identifier(column.name)}`
}

/** The ids subqueries read, under a name no query of the library uses. */
const ids = sql.raw('"xid"')
const idsFrom = sql`${jfMediaItemExternalIds} as ${ids}`

/** The item's id at one provider, as a subquery over an item id column. */
export function externalIdOf(itemId: Column | SQL, provider: string) {
  return sql<
    string | null
  >`(select ${ids}."external_id" from ${idsFrom} where ${ids}."item_id" = ${qualified(itemId)} and ${ids}."provider" = ${provider} and ${ids}."deleted_at" is null limit 1)`
}

/** A film's or a series' TMDB id, as a number, over an item id column. */
export function tmdbIdOf(itemId: Column | SQL) {
  return sql<
    number | null
  >`(select cast(${ids}."external_id" as integer) from ${idsFrom} where ${ids}."item_id" = ${qualified(itemId)} and ${ids}."provider" in (${PROVIDERS.tmdbMovie}, ${PROVIDERS.tmdbTv}) and ${ids}."deleted_at" is null limit 1)`.mapWith(
    (value: unknown) => (value === null ? null : Number(value)),
  )
}

/** The live items a provider's ids name, by id. */
export async function itemsByExternalIds(
  db: Db,
  provider: string,
  externalIds: readonly string[],
): Promise<Map<string, string>> {
  const found = new Map<string, string>()
  for (const chunk of chunks([...new Set(externalIds)])) {
    const rows = await db
      .select({ externalId: jfMediaItemExternalIds.externalId, itemId: jfMediaItemExternalIds.itemId })
      .from(jfMediaItemExternalIds)
      .innerJoin(jfMediaItems, eq(jfMediaItems.id, jfMediaItemExternalIds.itemId))
      .where(
        and(
          eq(jfMediaItemExternalIds.provider, provider),
          inArray(jfMediaItemExternalIds.externalId, chunk),
          isNull(jfMediaItemExternalIds.deletedAt),
          liveItem,
        ),
      )
    for (const row of rows) found.set(row.externalId, row.itemId)
  }
  return found
}

/** The item of a film (`movie`) or a series (`tv`) by its TMDB id. */
export async function itemByTmdbId(db: Db, kind: 'movie' | 'tv', tmdbId: number): Promise<string | null> {
  const found = await itemsByExternalIds(db, kind === 'movie' ? PROVIDERS.tmdbMovie : PROVIDERS.tmdbTv, [
    String(tmdbId),
  ])
  return found.get(String(tmdbId)) ?? null
}

/** Epoch milliseconds as the ISO string the older ports carry. */
export function iso(ms: number): string
export function iso(ms: number | null): string | null
export function iso(ms: number | null): string | null {
  return ms === null ? null : new Date(ms).toISOString()
}
