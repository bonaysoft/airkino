import { useCallback, useState } from 'react'
import { z } from 'zod'

/** How the member likes to read, kept on this device for every book. */
export interface ReaderPrefs {
  /** Text size, as a percentage of the book's own. */
  fontSize: number
  lineHeight: number
  font: 'book' | 'serif' | 'sans'
  flow: 'paginated' | 'scrolled'
  /** How fast the book is read aloud, 1 being the voice's own pace. */
  speechRate: number
}

export const FONT_SIZES = [80, 90, 100, 115, 130, 150, 175] as const
export const LINE_HEIGHTS = [1.3, 1.6, 1.9] as const
export const SPEECH_RATES = [0.75, 1, 1.25, 1.5, 2] as const

export const DEFAULT_READER_PREFS: ReaderPrefs = {
  fontSize: 100,
  lineHeight: 1.6,
  font: 'book',
  flow: 'paginated',
  speechRate: 1,
}

const STORAGE_KEY = 'airkino.reader'
const stored = z.object({
  version: z.literal(1),
  fontSize: z.number().refine((value) => (FONT_SIZES as readonly number[]).includes(value)),
  lineHeight: z.number().refine((value) => (LINE_HEIGHTS as readonly number[]).includes(value)),
  font: z.enum(['book', 'serif', 'sans']),
  flow: z.enum(['paginated', 'scrolled']),
  // Saved before read-aloud came, so a saved choice without it still reads.
  speechRate: z
    .number()
    .refine((value) => (SPEECH_RATES as readonly number[]).includes(value))
    .default(1),
})

/** The saved preferences; the defaults when none were saved or what was saved no longer reads. */
export function loadReaderPrefs(): ReaderPrefs {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_READER_PREFS
    const parsed = stored.safeParse(JSON.parse(raw))
    if (!parsed.success) return DEFAULT_READER_PREFS
    const { version: _, ...prefs } = parsed.data
    return prefs
  } catch {
    return DEFAULT_READER_PREFS
  }
}

function saveReaderPrefs(prefs: ReaderPrefs) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, ...prefs }))
  } catch {
    // A browser that keeps nothing still reads with the choice for this visit.
  }
}

export function useReaderPrefs(): [ReaderPrefs, (change: Partial<ReaderPrefs>) => void] {
  const [prefs, setPrefs] = useState(loadReaderPrefs)
  const update = useCallback((change: Partial<ReaderPrefs>) => {
    setPrefs((current) => {
      const next = { ...current, ...change }
      saveReaderPrefs(next)
      return next
    })
  }, [])
  return [prefs, update]
}
