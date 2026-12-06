// What the views use cases are given (ADR 0025, decision 9): views keeps nothing of its own, so
// it reads every module, and writes only through the module that owns the data.
import type { SubscriptionsDeps } from '@server/modules/subscriptions'

export type Deps = SubscriptionsDeps
