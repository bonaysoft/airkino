// Allowed: a later module reaching an earlier one through its index.ts.
import { readSetting } from '../../platform'

export const findMember = (id: string) => readSetting(id)
