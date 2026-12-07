import { metadataCooldownUntil } from '@server/modules/metadata'
import type { Deps } from './deps'
import { downloadArchivedOf } from './download-events'

const REFILE_LIMIT = 30
const REFILE_RETRY_MS = 24 * 3_600_000
const LEASE_MS = 120_000
const LEASE_KEY = 'backfill-library-files'

export async function refileUnfiledUploads(deps: Deps, now = Date.now()): Promise<{ published: number }> {
  const uploads = deps.downloadUploadsRepo
  if (!uploads || (await metadataCooldownUntil(deps, now))) return { published: 0 }
  const owner = crypto.randomUUID()
  if (!(await deps.leases.acquire(LEASE_KEY, owner, now, now + LEASE_MS))) return { published: 0 }
  let published = 0
  try {
    for (const { uploadId, ...file } of await uploads.listUnfiled(now, REFILE_LIMIT)) {
      await uploads.deferFiling(uploadId, now + REFILE_RETRY_MS)
      await deps.events.publish(downloadArchivedOf(file))
      published += 1
      if (await metadataCooldownUntil(deps, Date.now())) break
    }
  } finally {
    await deps.leases.release(LEASE_KEY, owner, Date.now())
  }
  if (published > 0) console.info(JSON.stringify({ event: 'library_file.backfill.published', published }))
  return { published }
}
