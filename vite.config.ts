import path from 'node:path'
import { cloudflare } from '@cloudflare/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react-swc'
import { defineConfig } from 'vite'

const appPort = Number(process.env.E2E_APP_PORT ?? 7171)
const e2eAppOrigin = `http://localhost:${appPort}`

export default defineConfig(() => {
  const isVitest = process.env.VITEST === 'true'
  const isE2e = Boolean(process.env.E2E_PERSIST)

  return {
    build: {
      outDir: 'dist',
      emptyOutDir: true,
    },
    environments: {
      airkino: {
        resolve: {
          conditions: ['browser', 'workerd', 'worker', 'module', 'development|production'],
          mainFields: ['browser', 'module', 'jsnext:main', 'jsnext'],
        },
      },
    },
    plugins: [
      react(),
      tailwindcss(),
      // E2E_PERSIST isolates the local D1/state from the default dev store so
      // end-to-end runs never clobber `pnpm dev` data.
      !isVitest &&
        cloudflare(
          isE2e
            ? {
                persistState: { path: process.env.E2E_PERSIST as string },
                config: {
                  vars: {
                    PUBLIC_APP_ORIGIN: e2eAppOrigin,
                    BETTER_AUTH_SECRET: 'e2e-better-auth-secret-at-least-32-characters',
                    CONNECTOR_CREDENTIALS_SECRET: 'e2e-independent-connector-secret-32-chars',
                    MUSIC_AUTO_TAGGING_ENABLED: 'true',
                  },
                },
              }
            : undefined,
        ),
    ].filter(Boolean),
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
        '@server': path.resolve(__dirname, './server'),
        '@shared': path.resolve(__dirname, './shared'),
      },
    },
    server: {
      port: appPort,
      allowedHosts: process.env.E2E_BASE_URL ? true : undefined,
    },
  }
})
