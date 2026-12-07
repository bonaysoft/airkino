import { readFileSync } from 'node:fs'
import path from 'node:path'
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-pool-workers'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react-swc'
import { playwright } from '@vitest/browser-playwright'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'
import { deriveSecret } from './server/modules/platform/domain/instance-secret'
import { bookReaderCommands } from './src/test/book-reader-commands'

// The API suite's instance secret. The secrets bound below are the ones the Worker entry derives
// from it, so requests through app.fetch and through the Worker entry agree.
const TEST_INSTANCE_SECRET = 'api-test-instance-secret-0123456789abcdef'

function mockServiceWorker(): Plugin {
  const script = readFileSync(path.resolve(__dirname, 'node_modules/msw/lib/mockServiceWorker.js'))
  return {
    name: 'msw-service-worker',
    configureServer(server) {
      server.middlewares.use('/mockServiceWorker.js', (_request, response) => {
        response.setHeader('Content-Type', 'text/javascript')
        response.end(script)
      })
    },
  }
}

const alias = {
  '@': path.resolve(__dirname, './src'),
  '@server': path.resolve(__dirname, './server'),
  '@shared': path.resolve(__dirname, './shared'),
}

export default defineConfig({
  test: {
    reporters: ['default', 'junit'],
    outputFile: { junit: 'reports/vitest-junit.xml' },
    // Coverage is collected from the unit project only (`pnpm test:coverage`);
    // the workerd pool does not support the v8 provider.
    coverage: {
      include: ['server/**/*.{ts,tsx}', 'shared/**/*.{ts,tsx}'],
      exclude: ['server/clients/**', 'server/api-tests/**', '**/*.test.ts', '**/*.d.ts'],
      reporter: ['text', 'text-summary', 'lcov', 'json'],
      thresholds: { statements: 55 },
    },
    projects: [
      // Server fast suite: pure domain rules, usecases over fake ports, adapters
      // over stubbed fetch, http wiring. Runs in node.
      {
        test: {
          name: 'unit',
          environment: 'node',
          include: ['server/**/*.test.ts', 'shared/**/*.test.ts'],
          exclude: ['server/api-tests/**'],
        },
        resolve: { alias },
      },
      // Frontend suite: pure lib helpers, the api client, and component/hook
      // tests with the API mocked at the network boundary (MSW). Runs in jsdom.
      {
        plugins: [react()],
        test: {
          name: 'web',
          environment: 'jsdom',
          include: ['src/**/*.test.{ts,tsx}'],
          exclude: ['src/**/*.browser.test.tsx'],
          setupFiles: ['./src/test/setup.ts'],
        },
        resolve: { alias },
      },
      {
        plugins: [react(), tailwindcss(), mockServiceWorker()],
        test: {
          name: 'browser',
          include: ['src/**/*.browser.test.tsx'],
          setupFiles: ['./src/test/browser-setup.ts'],
          expect: { poll: { timeout: 10_000 } },
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            viewport: { width: 1280, height: 720 },
            screenshotFailures: false,
            instances: [{ browser: 'chromium' }],
            commands: bookReaderCommands,
          },
        },
        resolve: { alias },
      },
      // API suite: full request flows through app.fetch inside workerd, with a
      // real D1 binding and the production migrations applied.
      {
        plugins: [
          cloudflareTest(async () => ({
            wrangler: {
              configPath: path.join(__dirname, 'wrangler.toml'),
            },
            miniflare: {
              compatibilityDate: '2026-06-03',
              compatibilityFlags: ['nodejs_compat'],
              d1Databases: ['DB'],
              bindings: {
                TEST_MIGRATIONS: await readD1Migrations(path.join(__dirname, 'migrations')),
                PUBLIC_APP_ORIGIN: 'https://airkino.test',
                // The API suite calls app.fetch directly, past resolveRuntimeEnv, so the resolved
                // secrets and Admin › Instance settings are bound as they would be filled in
                // (server/api-tests/test-env.ts types them).
                AIRKINO_SECRET: TEST_INSTANCE_SECRET,
                authSecret: await deriveSecret(TEST_INSTANCE_SECRET, 'better-auth'),
                connectorCredentialsSecret: await deriveSecret(TEST_INSTANCE_SECRET, 'connector-credentials'),
                downloadResourceRefSecret: await deriveSecret(TEST_INSTANCE_SECRET, 'download-resource-ref'),
                settings: {
                  mailFrom: null,
                  trakt: null,
                  musicAutoTagging: false,
                  stremioLiveStreamLimit: 2,
                  downloaderOrder: [],
                  pauseLimitMinutes: 30,
                },
                // Never read the real AirMeta: a test that needs it stubs fetch for this origin.
                AIRMETA_ORIGIN: 'https://airmeta.airkino.test',
                // Never register with the real cloud: a test that needs it stands its double in here.
                CLOUD_ORIGIN: 'https://cloud.airkino.test',
              },
            },
          })),
        ],
        test: {
          name: 'api',
          include: ['server/api-tests/**/*.test.ts'],
          setupFiles: ['./server/api-tests/start-each-test-empty.ts'],
          isolate: false,
        },
        resolve: { alias },
      },
    ],
  },
})
