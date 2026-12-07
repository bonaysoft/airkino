// drizzle-kit diffs schema.ts against only the newest snapshot in migrations/meta,
// and each snapshot is the whole schema. Keeping only the newest lets git see each
// new one as a rename of the last, so a PR shows the schema's change, not 6k lines.
import { readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const meta = 'migrations/meta'
const snapshots = readdirSync(meta)
  .filter((name) => name.endsWith('_snapshot.json'))
  .sort()
for (const name of snapshots.slice(0, -1)) rmSync(join(meta, name))
