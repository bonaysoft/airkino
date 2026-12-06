// What the discovery use cases are given (ADR 0024): discovery keeps nothing of its own, so it
// reads every module before it.
import type { SubscriptionsDeps } from '@server/modules/subscriptions'

export type Deps = SubscriptionsDeps
