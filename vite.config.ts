import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { cloudflare } from '@cloudflare/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react-swc'
import { defineConfig, type Plugin } from 'vite'
import { version as packageVersion } from './package.json'

function gitOutput(args: string[]): string | null {
  try {
    const output = execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    return output || null
  } catch {
    return null
  }
}

function resolveBuildVersion(): { version: string; commit: string | null } {
  const fromEnv = process.env.APP_VERSION?.trim()
  const fromPackage = packageVersion?.trim()
  const fromTag = gitOutput(['describe', '--tags', '--abbrev=0'])
  const rawVersion = fromEnv || fromPackage || fromTag || '0.0.0'
  const version = rawVersion.replace(/^v/i, '')
  const commit = process.env.WORKERS_CI_COMMIT_SHA?.trim().slice(0, 7) || gitOutput(['rev-parse', '--short', 'HEAD'])
  return { version, commit }
}

const FOLIATE_PDF = '\0foliate-js-pdf'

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

export default defineConfig(({ command }) => {
  const isVitest = process.env.VITEST === 'true'
  const buildVersion = resolveBuildVersion()

  return {
    define: {
      __APP_VERSION__: JSON.stringify(buildVersion.version),
      __APP_COMMIT__: JSON.stringify(buildVersion.commit),
    },
    build: {
      outDir: 'dist',
      emptyOutDir: true,
    },
    environments: {
      airtrove: {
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
      !isVitest && cloudflare(command === 'serve' ? { config: { services: [] } } : undefined),
    ].filter(Boolean),
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
        '@server': path.resolve(__dirname, './server'),
        '@shared': path.resolve(__dirname, './shared'),
      },
    },
    server: {
      port: 7171,
      watch: { ignored: ['**/coverage/**', '**/playwright-report/**', '**/test-results/**'] },
    },
  }
})
