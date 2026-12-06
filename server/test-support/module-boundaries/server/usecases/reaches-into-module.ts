// Forbidden: code outside a module importing anything of it but its index.ts.
import { findMember } from '../modules/identity/usecases/members'

export const inside = findMember
