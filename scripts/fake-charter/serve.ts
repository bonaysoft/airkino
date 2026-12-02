// Runs the Charter test double for local proof: `pnpm exec tsx scripts/fake-charter/serve.ts`.
// Point the instance at it with CHARTER_ORIGIN=http://localhost:7190 (tests only; deployments use the built-in origin). Besides Charter's own
// endpoints it serves GET /admin/instances, GET /admin/attachments,
// PUT /admin/claims/{userCode}/approval ({ "id"?, "name"? }) to approve a claim,
// DELETE /admin/instances/{instanceId}/account to release an instance, and
// PUT|DELETE /admin/instances/{instanceId}/license ({ "edition": "pro", "entitlements": ["pro"] }).
import { startFakeCharterServer } from './server'

const port = Number(process.env.FAKE_CHARTER_PORT ?? 7190)
await startFakeCharterServer(port, true)
console.log(`Fake Charter listening on http://localhost:${port}`)
