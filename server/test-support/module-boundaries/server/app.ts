// Allowed: the entry mounting a module through its index.ts.

// Forbidden: a file outside the modules that OUTSIDE_MODULES does not name, though it imports nothing.
import { leaf } from './helpers/leaf'
import { findMember } from './modules/identity'

export const mounted = [findMember, leaf]
