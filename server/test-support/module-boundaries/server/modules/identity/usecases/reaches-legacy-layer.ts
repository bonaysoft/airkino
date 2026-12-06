// Forbidden: a module reaching back into the layers that are still being cut up.
import { through } from '../../../usecases/uses-module-index'

export const legacy = through
