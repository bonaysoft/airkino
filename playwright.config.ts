import { defineConfig, devices, type ReporterDescription } from '@playwright/test'

const shard = process.env.SHARD
const suffix = shard ? `-${shard}` : ''
const reporters: ReporterDescription[] = [
  [process.env.CI ? 'github' : 'list'],
  ['junit', { outputFile: `reports/e2e-junit${suffix}.xml` }],
  ['json', { outputFile: `reports/playwright${suffix}.json` }],
]
if (process.env.CI) reporters.push(['blob', { outputDir: 'reports/blob-e2e' }])

export default defineConfig({
  testDir: './e2e',
  workers: process.env.CI ? 3 : undefined,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: reporters,
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
})
