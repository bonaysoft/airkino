import path from 'node:path'
import { cloudflare } from '@cloudflare/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react-swc'
import { defineConfig, type Plugin } from 'vite'

const FOLIATE_PDF = '\0foliate-js-pdf'

/**
 * The EPUB reader (foliate-js) can open PDFs through its own copy of PDF.js, which does not
 * bundle and would ship PDF.js twice; PDFs open in the reader's PDF.js view instead.
 */
function foliateWithoutPdf(): Plugin {
  return {
    name: 'foliate-js-without-pdf',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source === './pdf.js' && importer?.includes('/foliate-js/')) return FOLIATE_PDF
    },
    load(id) {
      if (id === FOLIATE_PDF) return "export function makePDF() { throw new Error('PDFs open in the PDF view') }"
    },
  }
}

const appPort = Number(process.env.E2E_APP_PORT ?? 7171)
const e2eAppOrigin = `http://localhost:${appPort}`

export default defineConfig(({ command }) => {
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
      foliateWithoutPdf(),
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
                  services: [],
                  vars: {
                    PUBLIC_APP_ORIGIN: e2eAppOrigin,
                    AIRKINO_SECRET: 'e2e-instance-secret-at-least-32-characters',
                  },
                },
              }
            : command === 'serve'
              ? { config: { services: [] } }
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
      // Test reports are written while `pnpm dev` runs; reloading the page for each one is noise.
      watch: { ignored: ['**/coverage/**', '**/playwright-report/**', '**/test-results/**'] },
    },
  }
})
