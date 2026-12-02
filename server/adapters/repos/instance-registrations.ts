import type { createDb } from '@server/db/client'
import { type InstanceRegistrationRow, instanceRegistrations } from '@server/db/schema'
import type { CharterLicense, InstanceRegistrationRecord, InstanceRegistrationsRepo } from '@server/usecases/ports'
import { asc, eq, isNull } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

export function createInstanceRegistrationsRepo(db: Db): InstanceRegistrationsRepo {
  async function get() {
    const rows = await db
      .select()
      .from(instanceRegistrations)
      .where(isNull(instanceRegistrations.deletedAt))
      .orderBy(asc(instanceRegistrations.id))
      .limit(1)
    return rows[0] ? toRecord(rows[0]) : null
  }

  return {
    get,

    async create({ id, keyThumbprint, privateKeyEncrypted, now }) {
      await db.insert(instanceRegistrations).values({
        id,
        keyThumbprint,
        privateKeyEncrypted,
        instanceId: null,
        licenseJson: null,
        syncedAt: null,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      })
      const registration = await get()
      if (!registration) throw new Error('The instance registration was not stored.')
      return registration
    },

    async saveRegistration(id, instanceId, now) {
      await db.update(instanceRegistrations).set({ instanceId, updatedAt: now }).where(eq(instanceRegistrations.id, id))
    },

    async saveSync(id, { instanceId, license, now }) {
      await db
        .update(instanceRegistrations)
        .set({ instanceId, licenseJson: license ? JSON.stringify(license) : null, syncedAt: now, updatedAt: now })
        .where(eq(instanceRegistrations.id, id))
    },

    async saveActivation(id, { licenseCodeHint, now }) {
      await db
        .update(instanceRegistrations)
        .set({ licenseCodeHint, activatedAt: now, updatedAt: now })
        .where(eq(instanceRegistrations.id, id))
    },
  }
}

function toRecord(row: InstanceRegistrationRow): InstanceRegistrationRecord {
  return {
    id: row.id,
    keyThumbprint: row.keyThumbprint,
    privateKeyEncrypted: row.privateKeyEncrypted,
    instanceId: row.instanceId,
    license: row.licenseJson ? (JSON.parse(row.licenseJson) as CharterLicense) : null,
    syncedAt: row.syncedAt,
    licenseCodeHint: row.licenseCodeHint,
    activatedAt: row.activatedAt,
  }
}
