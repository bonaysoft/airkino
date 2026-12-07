import { startFakeCloudServer } from './server'

const port = Number(process.env.FAKE_CLOUD_PORT ?? 7190)
await startFakeCloudServer(port, true)
console.log(`Fake the cloud listening on http://localhost:${port}`)
