// The media kinds as `composition.ts` assembles them, for tests that build their own deps.
import { assembleMediaKinds } from '@server/modules/requests'

export const testMediaKinds = assembleMediaKinds()
