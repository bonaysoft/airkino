// Forbidden: platform comes before identity in the module table, so it may not import it.
import { findMember } from '../../identity'

export const later = findMember
