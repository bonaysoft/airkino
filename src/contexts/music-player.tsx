import type { LibraryTrack } from '@shared/types'
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

/**
 * The music player (music.html's mini player): one audio element for the whole signed-in app,
 * so a song keeps playing while the member moves between pages.
 */
export interface MusicPlayer {
  queue: LibraryTrack[]
  index: number
  current: LibraryTrack | null
  playing: boolean
  position: number
  duration: number
  volume: number
  /** Plays these tracks from `start`; `shuffle` plays them in a random order instead. */
  play(tracks: LibraryTrack[], start?: number, options?: { shuffle?: boolean }): void
  toggle(): void
  next(): void
  previous(): void
  jump(index: number): void
  seek(seconds: number): void
  setVolume(volume: number): void
  close(): void
}

const MusicPlayerContext = createContext<MusicPlayer | null>(null)

/** A track that has played this long goes back to its start, not to the previous one. */
const RESTART_AFTER_SECONDS = 3

export function MusicPlayerProvider({ children }: { children: ReactNode }) {
  const audio = useRef<HTMLAudioElement | null>(null)
  const [queue, setQueue] = useState<LibraryTrack[]>([])
  const [index, setIndex] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [position, setPosition] = useState(0)
  const [duration, setDuration] = useState(0)
  const [volume, setVolumeState] = useState(1)
  // Bumped by play(), so choosing the track that is already loaded starts it again.
  const [loads, setLoads] = useState(0)
  const current = queue[index] ?? null
  const currentId = current?.id ?? null
  const currentRef = useRef(current)
  currentRef.current = current

  // A new current track loads and plays.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `loads` restarts the same track on purpose
  useEffect(() => {
    const element = audio.current
    const track = currentRef.current
    if (!element) return
    if (!track) {
      element.pause()
      element.removeAttribute('src')
      return
    }
    element.src = track.streamUrl
    setPosition(0)
    setDuration((track.durationMs ?? 0) / 1000)
    void element.play().catch(() => setPlaying(false))
  }, [currentId, loads])

  const play = useCallback((tracks: LibraryTrack[], start = 0, options?: { shuffle?: boolean }) => {
    if (tracks.length === 0) return
    const ordered = options?.shuffle ? shuffled(tracks) : tracks
    setQueue(ordered)
    setIndex(options?.shuffle ? 0 : Math.min(Math.max(start, 0), ordered.length - 1))
    setLoads((value) => value + 1)
  }, [])

  const next = useCallback(() => {
    setIndex((value) => {
      if (value + 1 < queue.length) return value + 1
      audio.current?.pause()
      return value
    })
  }, [queue.length])

  const previous = useCallback(() => {
    const element = audio.current
    if (element && element.currentTime > RESTART_AFTER_SECONDS) {
      element.currentTime = 0
      return
    }
    setIndex((value) => Math.max(0, value - 1))
  }, [])

  const value = useMemo<MusicPlayer>(
    () => ({
      queue,
      index,
      current,
      playing,
      position,
      duration,
      volume,
      play,
      next,
      previous,
      toggle() {
        const element = audio.current
        if (!element || !current) return
        if (playing) element.pause()
        else void element.play().catch(() => setPlaying(false))
      },
      jump(target) {
        if (target >= 0 && target < queue.length) setIndex(target)
      },
      seek(seconds) {
        const element = audio.current
        if (!element) return
        element.currentTime = seconds
        setPosition(seconds)
      },
      setVolume(level) {
        const clamped = Math.min(1, Math.max(0, level))
        if (audio.current) audio.current.volume = clamped
        setVolumeState(clamped)
      },
      close() {
        setQueue([])
        setIndex(0)
        setPlaying(false)
      },
    }),
    [queue, index, current, playing, position, duration, volume, play, next, previous],
  )

  return (
    <MusicPlayerContext.Provider value={value}>
      {children}
      {/* biome-ignore lint/a11y/useMediaCaption: songs have no captions; the mini player is the control surface */}
      <audio
        ref={audio}
        preload="auto"
        data-testid="music-audio"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(event) => setPosition(event.currentTarget.currentTime)}
        onDurationChange={(event) => {
          const seconds = event.currentTarget.duration
          if (Number.isFinite(seconds) && seconds > 0) setDuration(seconds)
        }}
        onEnded={next}
        className="hidden"
      />
    </MusicPlayerContext.Provider>
  )
}

export function useMusicPlayer(): MusicPlayer {
  const context = useContext(MusicPlayerContext)
  if (!context) throw new Error('MusicPlayerProvider is missing.')
  return context
}

function shuffled<T>(items: T[]): T[] {
  const copy = [...items]
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy
}
