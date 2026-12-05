import type { createDb } from '@server/db/client'
import { musicArtistProfiles } from '@server/db/schema'
import { generateUuidV7 } from '@server/domain/uuidv7'
import type { MusicArtistProfilesRepo } from '@server/usecases/ports'
import { and, eq, isNull, sql } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

const live = isNull(musicArtistProfiles.deletedAt)

export function createMusicArtistProfilesRepo(db: Db): MusicArtistProfilesRepo {
  return {
    async get(artistKey) {
      const [row] = await db
        .select()
        .from(musicArtistProfiles)
        .where(and(live, eq(musicArtistProfiles.artistKey, artistKey)))
        .limit(1)
      if (!row) return null
      return {
        artistKey: row.artistKey,
        status: row.status,
        backgroundUrl: row.profileJson.backgroundUrl,
        photoUrl: row.profileJson.photoUrl,
        biography: row.profileJson.biography,
        checkedAt: row.checkedAt,
        expiresAt: row.expiresAt,
      }
    },

    async save(record, now) {
      await db
        .insert(musicArtistProfiles)
        .values({
          id: generateUuidV7(now),
          artistKey: record.artistKey,
          status: record.status,
          profileJson: {
            backgroundUrl: record.backgroundUrl,
            photoUrl: record.photoUrl,
            biography: record.biography,
          },
          checkedAt: record.checkedAt,
          expiresAt: record.expiresAt,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        })
        .onConflictDoUpdate({
          target: musicArtistProfiles.artistKey,
          targetWhere: live,
          set: {
            status: sql`excluded.status`,
            profileJson: sql`excluded.profile_json`,
            checkedAt: sql`excluded.checked_at`,
            expiresAt: sql`excluded.expires_at`,
            updatedAt: sql`excluded.updated_at`,
          },
        })
    },
  }
}
