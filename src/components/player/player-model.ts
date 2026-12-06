import type { PlaybackSegment } from '@shared/types/shelf'

/** How far the arrow keys and the ±10 buttons jump. */
export const SEEK_STEP_SECONDS = 10
/** Without a credits marker, the next episode is offered this long before the end. */
export const NEXT_UP_LEAD_SECONDS = 30
/** How long the next-episode card counts down before playing it. */
export const NEXT_UP_COUNTDOWN_SECONDS = 8
/** How often the player saves where it is while playing. */
export const REPORT_INTERVAL_MS = 10_000

export type PlayerCommand =
  | { type: 'toggle-play' }
  | { type: 'seek-by'; seconds: number }
  | { type: 'volume-by'; delta: number }
  | { type: 'toggle-mute' }
  | { type: 'toggle-fullscreen' }
  | { type: 'cycle-subtitles' }
  | { type: 'next-episode' }
  | { type: 'skip-intro' }
  | { type: 'escape' }
  | { type: 'seek-to-share'; share: number }
  | { type: 'speed'; direction: 'up' | 'down' }

/** The player's keyboard shortcuts, the ones video sites share. */
export function commandForKey(
  event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey'>,
): PlayerCommand | null {
  if (event.metaKey || event.ctrlKey || event.altKey) return null
  if (/^[0-9]$/.test(event.key)) return { type: 'seek-to-share', share: Number(event.key) / 10 }
  switch (event.key) {
    case ' ':
    case 'k':
    case 'K':
      return { type: 'toggle-play' }
    case 'ArrowLeft':
    case 'j':
    case 'J':
      return { type: 'seek-by', seconds: -SEEK_STEP_SECONDS }
    case 'ArrowRight':
    case 'l':
    case 'L':
      return { type: 'seek-by', seconds: SEEK_STEP_SECONDS }
    case 'ArrowUp':
      return { type: 'volume-by', delta: 0.1 }
    case 'ArrowDown':
      return { type: 'volume-by', delta: -0.1 }
    case 'm':
    case 'M':
      return { type: 'toggle-mute' }
    case 'f':
    case 'F':
      return { type: 'toggle-fullscreen' }
    case 'c':
    case 'C':
      return { type: 'cycle-subtitles' }
    case 'n':
    case 'N':
      return { type: 'next-episode' }
    case 's':
    case 'S':
      return { type: 'skip-intro' }
    case 'Escape':
      return { type: 'escape' }
    case '>':
      return { type: 'speed', direction: 'up' }
    case '<':
      return { type: 'speed', direction: 'down' }
    default:
      return null
  }
}

/** Whether the opening titles are on screen, so Skip intro shows. */
export function inIntro(time: number, intro: PlaybackSegment | null): boolean {
  return intro !== null && time >= intro.start && time < intro.end - 1
}

/** When the next episode is offered: the credits marker, else shortly before the end. */
export function nextUpStart(duration: number, credits: PlaybackSegment | null): number | null {
  if (credits && credits.start > 0 && (!duration || credits.start < duration)) return credits.start
  if (!Number.isFinite(duration) || duration <= NEXT_UP_LEAD_SECONDS * 2) return null
  return duration - NEXT_UP_LEAD_SECONDS
}

/** Buffered stretches as shares of the length, for the scrub bar. */
export function bufferedShares(
  ranges: ReadonlyArray<readonly [number, number]>,
  duration: number,
): Array<[number, number]> {
  if (!duration || !Number.isFinite(duration)) return []
  return ranges.map(([start, end]) => [clampShare(start / duration), clampShare(end / duration)])
}

export function clampShare(value: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0))
}

/** The next value in a cycle of subtitle choices ("off" first), for the C key. */
export function nextInCycle<T>(values: readonly T[], current: T): T {
  if (values.length === 0) return current
  const index = values.indexOf(current)
  return values[(index + 1) % values.length] as T
}

/** The next faster or slower of the offered speeds, or the same speed at either end. */
export function stepRate(rates: readonly number[], current: number, direction: 'up' | 'down'): number {
  const sorted = [...rates].sort((a, b) => a - b)
  const next =
    direction === 'up' ? sorted.find((rate) => rate > current) : sorted.reverse().find((rate) => rate < current)
  return next ?? current
}

/** "1.5×", or "" at normal speed. */
export function rateLabel(rate: number): string {
  return rate === 1 ? '' : `${Number(rate.toFixed(2))}×`
}

/**
 * How far the picture's bottom edge sits above the bottom of its box when it is fitted inside
 * (a wide film on a phone held upright leaves bands above and below), in the box's pixels.
 */
export function pictureBottomInset(
  box: { width: number; height: number },
  picture: { width: number; height: number },
): number {
  if (!(box.width > 0 && box.height > 0 && picture.width > 0 && picture.height > 0)) return 0
  const fittedHeight = Math.min(box.height, (box.width * picture.height) / picture.width)
  return (box.height - fittedHeight) / 2
}
