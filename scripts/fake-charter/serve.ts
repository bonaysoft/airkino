// Runs the Charter test double for local proof: `pnpm exec tsx scripts/fake-charter/serve.ts`.
// Point the instance at it with CHARTER_URL=http://localhost:7190. Besides Charter's own
// endpoints it serves GET /admin/instances, GET /admin/attachments, and
// PUT|DELETE /admin/instances/{instanceId}/license ({ "entitlements": ["hosted_download"] }),
// POST /admin/license-codes ({ "edition": "pro", "entitlements": ["pro", "hosted_download"] }) and GET /admin/usage.
import { startFakeCharterServer } from './server'

const port = Number(process.env.FAKE_CHARTER_PORT ?? 7190)
await startFakeCharterServer(port, true)
console.log(`Fake Charter listening on http://localhost:${port}`)
