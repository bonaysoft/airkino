// Runs the cloud test double for local proof: `pnpm exec tsx scripts/fake-cloud/serve.ts`.
// Point the instance at it with CLOUD_ORIGIN=http://localhost:7190 (tests only; deployments use the built-in origin). Besides the cloud's own
// endpoints it serves GET /admin/instances, GET /admin/attachments,
// PUT /admin/claims/{userCode}/approval ({ "id"?, "name"? }) to approve a claim,
// DELETE /admin/instances/{instanceId}/account to release an instance, and
// PUT|DELETE /admin/instances/{instanceId}/license ({ "edition": "pro", "entitlements": ["pro"] }).
import { startFakeCloudServer } from './server'

const port = Number(process.env.FAKE_CLOUD_PORT ?? 7190)
await startFakeCloudServer(port, true)
console.log(`Fake the cloud listening on http://localhost:${port}`)
