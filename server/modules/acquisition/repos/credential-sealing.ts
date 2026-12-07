import type { createDb } from '@server/db/client'
import { downloaders, type indexers } from '@server/db/schema'
import type { SecretSealer } from '@server/modules/platform'
import { and, eq } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

export class UnsealableCredentialsError extends Error {
  constructor(table: string, id: string) {
    super(`${table} row ${id} holds neither sealed credentials nor JSON.`)
    this.name = 'UnsealableCredentialsError'
  }
}

export function createCredentialSealing(db: Db, sealer: SecretSealer, table: typeof downloaders | typeof indexers) {
  const name = table === downloaders ? 'downloaders' : 'indexers'
  let sealing: Promise<number> | undefined

  async function sealUnsealed(): Promise<number> {
    const rows = await db.select({ id: table.id, value: table.credentialsEncrypted }).from(table)
    let sealed = 0
    for (const row of rows) {
      if (sealer.isSealed(row.value)) continue
      const changed = await db
        .update(table)
        .set({ credentialsEncrypted: await sealer.seal(parsePlain(row.id, row.value)) })
        .where(and(eq(table.id, row.id), eq(table.credentialsEncrypted, row.value)))
        .returning({ id: table.id })
      sealed += changed.length
    }
    return sealed
  }

  function parsePlain(id: string, value: string): unknown {
    try {
      return JSON.parse(value) as unknown
    } catch {
      throw new UnsealableCredentialsError(name, id)
    }
  }

  return {
    sealUnsealed,
    async open(id: string, value: string): Promise<Record<string, string>> {
      if (sealer.isSealed(value)) return (await sealer.open(value)) as Record<string, string>
      sealing ??= sealUnsealed().finally(() => {
        sealing = undefined
      })
      await sealing
      const [row] = await db.select({ value: table.credentialsEncrypted }).from(table).where(eq(table.id, id))
      if (!row || !sealer.isSealed(row.value)) throw new UnsealableCredentialsError(name, id)
      return (await sealer.open(row.value)) as Record<string, string>
    },
  }
}
