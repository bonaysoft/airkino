// Uploads archived but never filed (ADR 0025): those completed before the library filed what a
// download archived, or whose `download.archived` subscriber gave up. Acquisition keeps the
// uploads, so it finds them and publishes `download.archived` for them again; the library files
// each one as it would a fresh upload, and a filing that fails is retried from `jobs`.
import { metadataCooldownUntil } from '@server/modules/metadata'
import type { Deps } from './deps'
import { downloadArchivedOf } from './download-events'

/** How many unfiled uploads one run hands the library again. */
const REFILE_LIMIT = 30
/** An upload handed again waits a day before the next run hands it again, if it is still unfiled. */
const REFILE_RETRY_MS = 24 * 3_600_000
/** How long one run holds its lease, so two Workers do not hand the same uploads at once. */
const LEASE_MS = 120_000
const LEASE_KEY = 'backfill-library-files'

/**
 * Publishes `download.archived` again for completed uploads the library holds no file for. Waits
 * out a metadata cooldown, since filing reads metadata, stops at the first filing that meets
 * AirMeta busy, and runs one at a time under a lease.
 */
export async function refileUnfiledUploads(deps: Deps, now = Date.now()): Promise<{ published: number }> {
  const uploads = deps.downloadUploadsRepo
  if (!uploads || (await metadataCooldownUntil(deps, now))) return { published: 0 }
  const owner = crypto.randomUUID()
  if (!(await deps.leases.acquire(LEASE_KEY, owner, now, now + LEASE_MS))) return { published: 0 }
  let published = 0
  try {
    for (const { uploadId, ...file } of await uploads.listUnfiled(now, REFILE_LIMIT)) {
      // Deferred first: a filing that files nothing, or fails, is not handed again at once.
      await uploads.deferFiling(uploadId, now + REFILE_RETRY_MS)
      await deps.events.publish(downloadArchivedOf(file))
      published += 1
      // A filing that met AirMeta busy holds its cooldown: the rest wait for the next run.
      if (await metadataCooldownUntil(deps, Date.now())) break
    }
  } finally {
    await deps.leases.release(LEASE_KEY, owner, Date.now())
  }
  if (published > 0) console.info(JSON.stringify({ event: 'library_file.backfill.published', published }))
  return { published }
}
