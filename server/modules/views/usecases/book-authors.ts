import { listBookAuthorWorks } from '@server/modules/metadata'
import type { Deps } from './deps'

/** Annotates the related works with drive availability in one local read. */
export async function listRelatedBookWorks(deps: Deps, id: string, page: number, pageSize: number) {
  const [works, files] = await Promise.all([
    listBookAuthorWorks(deps, id, page, pageSize),
    deps.bookLibraryRepo.listFiles(),
  ])
  const held = new Set(files.map(({ book }) => book.bookKey))
  return { ...works, results: works.results.map((item) => ({ ...item, held: held.has(item.mediaKey) })) }
}
