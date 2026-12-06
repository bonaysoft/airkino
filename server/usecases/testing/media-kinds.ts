// The media kinds as `composition.ts` assembles them, for tests that build their own deps.
import { assembleMediaKinds } from '@server/modules/requests'
import { mediaKindReads } from '../media-kind-reads'

export const testMediaKinds = assembleMediaKinds(mediaKindReads)
