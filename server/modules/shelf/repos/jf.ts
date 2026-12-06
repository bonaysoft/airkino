// What the shelf's repos read of the library's catalog (airfin-core's jf_ tables), which the shelf
// may read because it uses the library (ADR 0025, decision 8): a member's rows are joined to the
// items they are on. The library's own helpers stay in its repos, which no other module imports.
import type { createDb } from '@server/db/client'
import { jfMediaItemExternalIds, jfMediaItems } from '@server/db/schema'
import { PROVIDERS } from '@server/modules/library'
import { and, eq, isNull, sql } from 'drizzle-orm'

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

/** The TMDB id of a film or series in `jf_media_items`, as a number, for a select over that table. */
export const itemTmdbId = sql<
  number | null
>`(select cast("xid"."external_id" as integer) from ${jfMediaItemExternalIds} as "xid" where "xid"."item_id" = "jf_media_items"."id" and "xid"."provider" in (${PROVIDERS.tmdbMovie}, ${PROVIDERS.tmdbTv}) and "xid"."deleted_at" is null limit 1)`.mapWith(
  (value: unknown) => (value === null ? null : Number(value)),
)

/** The item of a film (`movie`) or a series (`tv`) by its TMDB id. */
export async function itemByTmdbId(db: Db, kind: 'movie' | 'tv', tmdbId: number): Promise<string | null> {
  const [row] = await db
    .select({ itemId: jfMediaItemExternalIds.itemId })
    .from(jfMediaItemExternalIds)
    .innerJoin(jfMediaItems, eq(jfMediaItems.id, jfMediaItemExternalIds.itemId))
    .where(
      and(
        eq(jfMediaItemExternalIds.provider, kind === 'movie' ? PROVIDERS.tmdbMovie : PROVIDERS.tmdbTv),
        eq(jfMediaItemExternalIds.externalId, String(tmdbId)),
        isNull(jfMediaItemExternalIds.deletedAt),
        liveItem,
      ),
    )
    .limit(1)
  return row?.itemId ?? null
}

/** Epoch milliseconds as the ISO string the older ports carry. */
export function iso(ms: number): string
export function iso(ms: number | null): string | null
export function iso(ms: number | null): string | null {
  return ms === null ? null : new Date(ms).toISOString()
}
