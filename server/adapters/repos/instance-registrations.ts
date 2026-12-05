import type { createDb } from '@server/db/client'
import { type InstanceRegistrationRow, instanceRegistrations } from '@server/db/schema'
import type {
  CloudAccount,
  CloudLicense,
  CloudLinks,
  CloudService,
  InstanceRegistrationRecord,
  InstanceRegistrationsRepo,
} from '@server/usecases/ports'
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
        accountJson: null,
        servicesJson: null,
        linksJson: null,
        hostedRefusal: null,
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

    async saveSync(id, { instanceId, account, services, links, license, metadataCredential, now }) {
      await db
        .update(instanceRegistrations)
        .set({
          instanceId,
          licenseJson: license ? JSON.stringify(license) : null,
          accountJson: account ? JSON.stringify({ ...account, metadataCredential }) : null,
          servicesJson: JSON.stringify(services),
          linksJson: links ? JSON.stringify(links) : null,
          syncedAt: now,
          updatedAt: now,
        })
        .where(eq(instanceRegistrations.id, id))
    },

    async saveHostedRefusal(id, hostedRefusal, now) {
      await db
        .update(instanceRegistrations)
        .set({ hostedRefusal, updatedAt: now })
        .where(eq(instanceRegistrations.id, id))
    },
  }
}

function toRecord(row: InstanceRegistrationRow): InstanceRegistrationRecord {
  const storedAccount = row.accountJson
    ? (JSON.parse(row.accountJson) as CloudAccount & { metadataCredential?: string })
    : null
  return {
    id: row.id,
    keyThumbprint: row.keyThumbprint,
    privateKeyEncrypted: row.privateKeyEncrypted,
    instanceId: row.instanceId,
    license: row.licenseJson ? (JSON.parse(row.licenseJson) as CloudLicense) : null,
    account: storedAccount ? { id: storedAccount.id, name: storedAccount.name } : null,
    metadataCredential: storedAccount?.metadataCredential,
    services: row.servicesJson ? (JSON.parse(row.servicesJson) as CloudService[]) : [],
    links: row.linksJson ? (JSON.parse(row.linksJson) as CloudLinks) : null,
    hostedRefusal: row.hostedRefusal,
    syncedAt: row.syncedAt,
  }
}
