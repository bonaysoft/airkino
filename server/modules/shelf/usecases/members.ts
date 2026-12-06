// A removed member's state on items: deleted when identity tells of the removal (`member.removed`).
import type { Shelf } from '../ports'

/** Deletes every row of a member the shelf keeps. Safe to run twice: a second run finds none. */
export async function forgetMember(deps: Pick<Shelf, 'memberRowsRepo'>, removed: { userId: string }): Promise<void> {
  await deps.memberRowsRepo.deleteMember(removed.userId)
}
