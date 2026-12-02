import { useSyncExternalStore } from 'react'

/** The appearance a person picks in Settings › Account. `system` follows the device. */
export type ThemePreference = 'system' | 'light' | 'dark'
export type Theme = 'light' | 'dark'

/** Also read by the first-paint script in index.html; keep the two in step. */
export const THEME_STORAGE_KEY = 'airkino.theme'

const LIGHT_QUERY = '(prefers-color-scheme: light)'
const listeners = new Set<() => void>()
let memoryPreference: ThemePreference | null = null

export function getThemePreference(): ThemePreference {
  if (memoryPreference) return memoryPreference
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY)
    if (stored === 'light' || stored === 'dark') return stored
  } catch {
    // Storage blocked: follow the device.
  }
  return 'system'
}

/** The theme a preference resolves to; with no device preference the product stays dark. */
export function resolveTheme(preference: ThemePreference): Theme {
  if (preference !== 'system') return preference
  return window.matchMedia?.(LIGHT_QUERY).matches ? 'light' : 'dark'
}

/** Sets the page theme on <html>, which the design tokens in globals.css key off. */
export function applyTheme(theme: Theme = resolveTheme(getThemePreference())) {
  document.documentElement.dataset.theme = theme
  for (const listener of listeners) listener()
}

export function setThemePreference(preference: ThemePreference) {
  memoryPreference = null
  try {
    if (preference === 'system') window.localStorage.removeItem(THEME_STORAGE_KEY)
    else window.localStorage.setItem(THEME_STORAGE_KEY, preference)
  } catch {
    // Storage blocked: the choice lasts for this page only.
    memoryPreference = preference
  }
  applyTheme(resolveTheme(preference))
}

/** Follows the device while the preference is `system`, and choices made in other tabs. */
export function watchTheme(): () => void {
  const query = window.matchMedia?.(LIGHT_QUERY)
  const onDevice = () => {
    if (getThemePreference() === 'system') applyTheme()
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key === THEME_STORAGE_KEY) applyTheme()
  }
  query?.addEventListener('change', onDevice)
  window.addEventListener('storage', onStorage)
  return () => {
    query?.removeEventListener('change', onDevice)
    window.removeEventListener('storage', onStorage)
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function currentTheme(): Theme {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'
}

export function useThemePreference(): [ThemePreference, (preference: ThemePreference) => void] {
  const preference = useSyncExternalStore(subscribe, getThemePreference, () => 'system' as const)
  return [preference, setThemePreference]
}

/** The theme the page is showing, for surfaces that sit inside a dark artwork region. */
export function usePageTheme(): Theme {
  return useSyncExternalStore(subscribe, currentTheme, () => 'dark' as const)
}
