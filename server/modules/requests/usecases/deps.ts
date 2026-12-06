// What the requests use cases are given (ADR 0024): the module's own requests, the modules it
// stands on, and what `composition.ts` passes in.
import type { AcquisitionDeps } from '@server/modules/acquisition'
import type { Identity } from '@server/modules/identity'
import type { LibraryDeps } from '@server/modules/library'
import type { Notifications } from '@server/modules/notifications'
import type { EditionUsage, Platform } from '@server/modules/platform'
import type { RequestsRepo } from '../ports'
import type { MediaKinds } from './kinds'

export type Deps = Platform &
  Identity &
  Notifications &
  LibraryDeps &
  AcquisitionDeps & {
    requestsRepo: RequestsRepo
    /** Each media kind's library, acquisition and requests faces (ADR 0024, decision 9). */
    mediaKinds: MediaKinds
    /** Starts automatic fulfilment of a request in the background. */
    requestFulfilmentQueue?: { enqueue(input: { requestId: string }, delaySeconds?: number): Promise<void> }
    /** What counts against Community's limits, read from the modules that own each thing counted. */
    editionUsage: EditionUsage
  }
