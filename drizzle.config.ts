import { defineConfig } from 'drizzle-kit'

// schema.ts is the single source of truth; migrations are GENERATED
// (`pnpm db:generate`), never hand-written. The first is the baseline of ADR 0024;
// each later one is a diff with a timestamp prefix, so they sort and never collide.
export default defineConfig({
  dialect: 'sqlite',
  schema: './server/db/schema.ts',
  out: './migrations',
  migrations: { prefix: 'timestamp' },
})
