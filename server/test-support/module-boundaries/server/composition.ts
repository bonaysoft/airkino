// Allowed: composition.ts builds a module through its wiring.ts.
import { createIdentity } from './modules/identity/wiring'

export const identity = createIdentity()
