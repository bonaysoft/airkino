import { describe, expect, it } from 'vitest'
import { bufferedShares, commandForKey, inIntro, nextInCycle, nextUpStart } from './player-model'

const key = (value: string, modifiers: Partial<KeyboardEvent> = {}) =>
  commandForKey({ key: value, metaKey: false, ctrlKey: false, altKey: false, ...modifiers })

describe('player model', () => {
  it("maps the player's keys to its commands [spec: playback/keyboard]", () => {
    expect([' ', 'k', 'K'].map((value) => key(value))).toEqual(Array(3).fill({ type: 'toggle-play' }))
    expect(key('ArrowLeft')).toEqual({ type: 'seek-by', seconds: -10 })
    expect(key('j')).toEqual({ type: 'seek-by', seconds: -10 })
    expect(key('ArrowRight')).toEqual({ type: 'seek-by', seconds: 10 })
    expect(key('L')).toEqual({ type: 'seek-by', seconds: 10 })
    expect(key('ArrowUp')).toEqual({ type: 'volume-by', delta: 0.1 })
    expect(key('ArrowDown')).toEqual({ type: 'volume-by', delta: -0.1 })
    expect(key('m')).toEqual({ type: 'toggle-mute' })
    expect(key('f')).toEqual({ type: 'toggle-fullscreen' })
    expect(key('c')).toEqual({ type: 'cycle-subtitles' })
    expect(key('n')).toEqual({ type: 'next-episode' })
    expect(key('s')).toEqual({ type: 'skip-intro' })
    expect(key('Escape')).toEqual({ type: 'escape' })
    expect(key('x')).toBeNull()
    expect(key(' ', { metaKey: true })).toBeNull()
    expect(key('f', { ctrlKey: true })).toBeNull()
    expect(key('k', { altKey: true })).toBeNull()
  })

  it('shows Skip intro during the opening, and offers the next episode at the credits [spec: playback/next-episode]', () => {
    const intro = { start: 30, end: 90 }
    expect(inIntro(29, intro)).toBe(false)
    expect(inIntro(45, intro)).toBe(true)
    expect(inIntro(89.5, intro)).toBe(false)
    expect(inIntro(45, null)).toBe(false)

    expect(nextUpStart(3000, { start: 2900, end: 3000 })).toBe(2900)
    expect(nextUpStart(3000, null)).toBe(2970)
    expect(nextUpStart(40, null)).toBeNull()
    expect(nextUpStart(Number.NaN, null)).toBeNull()
  })

  it('reads buffered stretches as shares and cycles subtitles [spec: playback/play-while-downloading]', () => {
    const ranges = {
      length: 2,
      start: (index: number) => [0, 50][index] as number,
      end: (index: number) => [20, 300][index] as number,
    }
    expect(bufferedShares(ranges, 200)).toEqual([
      [0, 0.1],
      [0.25, 1],
    ])
    expect(bufferedShares(ranges, Number.NaN)).toEqual([])
    expect(nextInCycle(['off', '0', '1'], '1')).toBe('off')
    expect(nextInCycle(['off', '0'], 'off')).toBe('0')
    expect(nextInCycle([], 'off')).toBe('off')
  })
})
