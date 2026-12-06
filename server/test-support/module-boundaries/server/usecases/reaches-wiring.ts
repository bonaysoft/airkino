// Forbidden: anything but composition.ts and the API tests importing a module's wiring.ts.
import { createIdentity } from '../modules/identity/wiring'

export const built = createIdentity()
