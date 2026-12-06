// Requested items recorded in a memory catalog without reading their details: for tests of the
// request flow, where the card a kind would read is beside the point. Used from a `vi.mock` of
// `../media-kinds`, which replaces `requestedItem` with `describedPlainly(real.requestedItem)`.
import type { MemoryLibraryCatalog } from '@server/modules/library'
import type { MediaKind, RequestTarget } from '../media-kinds'

type RequestedItem = (
  target: RequestTarget,
) => { kind: MediaKind; key: Parameters<MemoryLibraryCatalog['put']>[0] } | null

/** The item each target names, put in the catalog under its media key as its title. */
export function describedPlainly(requestedItem: RequestedItem): RequestedItem {
  return (target) => {
    const named = requestedItem(target)
    if (!named) return null
    const describeRequested: MediaKind['describeRequested'] = async (deps) =>
      (deps.libraryCatalog as MemoryLibraryCatalog).put(named.key, { title: target.mediaKey })
    return { ...named, kind: { ...named.kind, describeRequested } }
  }
}
