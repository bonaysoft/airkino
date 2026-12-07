import { readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const meta = 'migrations/meta'
const snapshots = readdirSync(meta)
  .filter((name) => name.endsWith('_snapshot.json'))
  .sort()
for (const name of snapshots.slice(0, -1)) rmSync(join(meta, name))
