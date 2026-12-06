import { PLAYER_KINDS, type PlayerKind } from '@shared/types/library'

/** The players the play menu lists, the web player first. */
export const PLAYERS: readonly PlayerKind[] = PLAYER_KINDS

export const PLAYER_NAMES: Record<Exclude<PlayerKind, 'web'>, string> = {
  iina: 'IINA',
  vlc: 'VLC',
  infuse: 'Infuse',
}

/**
 * The player Play uses: the member's default, except that a version the browser cannot play goes
 * to the first external player (UX: "falls back to the first external player").
 */
export function effectivePlayer(preferred: PlayerKind | undefined, webPlayable: boolean): PlayerKind {
  const player = preferred ?? 'web'
  return player === 'web' && !webPlayable ? 'iina' : player
}

/** Whether this browser runs on an iPhone, iPad or Apple TV-like touch device, where VLC takes a URL. */
export function isAppleMobile(nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> = navigator): boolean {
  if (/iPhone|iPad|iPod/.test(nav.userAgent)) return true
  // iPadOS reports itself as a Mac with touch.
  return /Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1
}

/**
 * The URL that opens a play address in an external player, each verified against the player's
 * own source or documentation:
 * - IINA: `iina://open?url=` (iina/iina AppDelegate.swift, `parsePendingURL`; macOS).
 * - Infuse: `infuse://x-callback-url/play?url=&position=` (Firecore, "API for Third-Party Apps &
 *   Services"; iPhone, iPad, Apple TV, Mac and Vision). `position` is whole seconds.
 * - VLC: `vlc-x-callback://x-callback-url/stream?url=` (videolan/vlc-ios URLHandler.swift; iOS,
 *   iPadOS and tvOS). VLC for the desktop registers no URL scheme, so there it is null and the
 *   address is copied for File → Open Network instead.
 */
export function externalPlayerUrl(
  player: Exclude<PlayerKind, 'web'>,
  address: string,
  options: { positionSeconds?: number; appleMobile?: boolean } = {},
): string | null {
  const url = encodeURIComponent(address)
  switch (player) {
    case 'iina':
      return `iina://open?url=${url}`
    case 'infuse': {
      const position = Math.floor(options.positionSeconds ?? 0)
      return `infuse://x-callback-url/play?url=${url}${position > 0 ? `&position=${position}` : ''}`
    }
    case 'vlc':
      return options.appleMobile ? `vlc-x-callback://x-callback-url/stream?url=${url}` : null
  }
}

/** Seconds as "1:02:03" or "2:03", as the player's clock shows them. */
export function formatClock(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0))
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  const pad = (value: number) => String(value).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

/** Whole hours and minutes left, for "Resume · 1 h 18 min left"; at least one minute. */
export function timeLeft(positionSeconds: number, durationSeconds: number): { hours: number; minutes: number } {
  const left = Math.max(60, durationSeconds - positionSeconds)
  const minutes = Math.round(left / 60)
  return { hours: Math.floor(minutes / 60), minutes: minutes % 60 }
}

/** Whether a saved place is worth resuming: started, and not within the last few minutes. */
export function canResume(positionSeconds: number, durationSeconds: number | null): boolean {
  if (positionSeconds < 30) return false
  if (durationSeconds === null) return true
  return positionSeconds < durationSeconds * 0.9
}
