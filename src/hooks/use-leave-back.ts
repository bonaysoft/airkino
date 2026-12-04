import type { MouseEvent } from 'react'
import { useLocation, useNavigate } from 'react-router'

/**
 * A click handler for the player's link back to the page it was opened from. When the app opened
 * the player, going back returns there, so the history holds that page once: following the link
 * would add it again, and that page's own Back would then lead back to itself. Opened straight
 * from an address, the link is followed.
 */
export function useLeaveBack(): (event: MouseEvent<HTMLAnchorElement>) => void {
  const navigate = useNavigate()
  // The entry the app was opened at has the key "default".
  const openedInApp = useLocation().key !== 'default'
  return (event) => {
    if (!openedInApp) return
    event.preventDefault()
    navigate(-1)
  }
}
