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

export default defineConfig(({ command }) => {
  const isVitest = process.env.VITEST === 'true'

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
      // Test reports are written while `pnpm dev` runs; reloading the page for each one is noise.
      watch: { ignored: ['**/coverage/**', '**/playwright-report/**', '**/test-results/**'] },
    },
  }
})
