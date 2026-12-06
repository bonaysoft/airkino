// Forbidden: the entry importing anything of a module but its index.ts.
import { findMember } from './modules/identity/usecases/members'

export const inside = findMember
