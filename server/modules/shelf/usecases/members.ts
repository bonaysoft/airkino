import type { Shelf } from '../ports'

export async function forgetMember(deps: Pick<Shelf, 'memberRowsRepo'>, removed: { userId: string }): Promise<void> {
  await deps.memberRowsRepo.deleteMember(removed.userId)
}
