/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest'

// Page code, without tests, the test helpers, and the vendored shadcn/ui primitives
// (generated; they already speak the token aliases).
const sources: Record<string, string> = import.meta.glob<string>(
  ['/src/**/*.{ts,tsx}', '!/src/**/*.test.{ts,tsx}', '!/src/test/**', '!/src/components/ui/**'],
  { query: '?raw', import: 'default', eager: true },
)

const LITERAL_COLOUR = [
  /#[0-9a-fA-F]{3,8}\b/,
  /#[0-9a-fA-F]{6}(?=_)/,
  /\brgba?\(/,
  /\b(?:hsla?|oklch|oklab)\(/,
  /\b(?:bg|text|border|ring|from|via|to|fill|stroke|outline|divide|decoration|shadow|accent|caret|placeholder)-(?:white|black|(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3})\b/,
]

describe('design tokens', () => {
  it('page code uses the theme tokens, never a literal colour (DESIGN.md, Colors)', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(50)
    const offences = Object.entries(sources).flatMap(([file, source]) =>
      source
        .split('\n')
        .flatMap((line, index) =>
          LITERAL_COLOUR.some((pattern) => pattern.test(line)) ? [`${file}:${index + 1}: ${line.trim()}`] : [],
        ),
    )
    expect(offences).toEqual([])
  })
})
