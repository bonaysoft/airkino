import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

describe('app entry', () => {
  it('loads the global stylesheet before anything else, so Tailwind sets its layer order', () => {
    const source = readFileSync(resolve(__dirname, 'main.tsx'), 'utf8')
    const firstImport = source.match(/^import .+$/m)?.[0]
    expect(firstImport).toBe("import './styles/globals.css'")
  })
})
