// Forbidden: reaching into another module past its index.ts.
import { readSetting } from '../../platform/usecases/settings'

export const bypass = readSetting
