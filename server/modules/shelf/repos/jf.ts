import { type createDb, rowsPerStatement } from '@server/db/client'
import { jfMediaItemExternalIds, jfMediaItems } from '@server/db/schema'
import { PROVIDERS } from '@server/modules/library'
import { and, eq, isNull, sql } from 'drizzle-orm'

export type Db = ReturnType<typeof createDb>

export const IDS_PER_STATEMENT = rowsPerStatement(1, 20)

export function chunks<T>(values: readonly T[], size = IDS_PER_STATEMENT): T[][] {
  const out: T[][] = []
  for (let start = 0; start < values.length; start += size) out.push(values.slice(start, start + size))
  return out
}

export const liveItem = isNull(jfMediaItems.deletedAt)

export const itemTmdbId = sql<
  number | null
>`(select cast("xid"."external_id" as integer) from ${jfMediaItemExternalIds} as "xid" where "xid"."item_id" = "jf_media_items"."id" and "xid"."provider" in (${PROVIDERS.tmdbMovie}, ${PROVIDERS.tmdbTv}) and "xid"."deleted_at" is null limit 1)`.mapWith(
  (value: unknown) => (value === null ? null : Number(value)),
)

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

export function iso(ms: number): string
export function iso(ms: number | null): string | null
export function iso(ms: number | null): string | null {
  return ms === null ? null : new Date(ms).toISOString()
}
