import { defineConfig, devices } from '@playwright/test'

const appPort = requiredPort('E2E_APP_PORT')
const oidcPort = requiredPort('E2E_OIDC_PORT')
const baseURL = `http://localhost:${appPort}`
const persistPath = required('E2E_PERSIST')

// E2E runs against the real stack: vite dev serves the SPA + the Worker against
// an isolated local D1 (E2E_PERSIST) and a protocol-faithful local OIDC issuer.
// CI runs the suite as parallel groups: E2E_ONLY names the spec files of a
// group, E2E_EXCLUDE the ones the catch-all group leaves to the others.
const only = specList('E2E_ONLY')
const exclude = specList('E2E_EXCLUDE')

export default defineConfig({
  testDir: './e2e',
  ...(only.length > 0 && { testMatch: only }),
  ...(exclude.length > 0 && { testIgnore: exclude }),
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: `FAKE_OIDC_PORT=${oidcPort} FAKE_OIDC_APP_ORIGIN=${baseURL} pnpm e2e:provider`,
      url: `http://localhost:${oidcPort}/.well-known/openid-configuration`,
      timeout: 120_000,
      reuseExistingServer: false,
    },
    {
      command: `E2E_APP_PORT=${appPort} E2E_OIDC_PORT=${oidcPort} E2E_PERSIST=${persistPath} pnpm e2e:server`,
      url: `${baseURL}/api/health`,
      timeout: 120_000,
      reuseExistingServer: false,
    },
  ],
})

function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`${name} must be set by scripts/run-e2e.mjs.`)
  return value
}

function requiredPort(name: string): number {
  const value = Number(required(name))
  if (!Number.isInteger(value) || value < 1 || value > 65_535) throw new Error(`${name} must be a valid port.`)
  return value
}

function specList(name: string): string[] {
  return (process.env[name] ?? '')
    .split(',')
    .map((spec) => spec.trim())
    .filter(Boolean)
    .map((spec) => `**/${spec}.spec.ts`)
}
