// First, so Tailwind declares the order of its cascade layers before any library stylesheet
// (Video.js's skin declares base, components and utilities of its own). Otherwise Tailwind's
// properties layer, which resets --tw-translate-* and the like for older WebKit, outranks the
// utilities and every translate, scale and rotate class does nothing there.
import './styles/globals.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './i18n'
import { inJellyfinDesktop } from './lib/jellyfin-desktop'
import { applyTheme, watchTheme } from './lib/theme'

applyTheme()
watchTheme()
// See html.jellyfin-desktop in globals.css.
if (inJellyfinDesktop()) document.documentElement.classList.add('jellyfin-desktop')

const root = document.getElementById('root')

if (!root) {
  throw new Error('Root element #root was not found.')
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
