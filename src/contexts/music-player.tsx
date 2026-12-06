import type { LibraryTrack } from '@shared/types/library'
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

/**
 * The player (music.html's mini player): one audio element for the whole signed-in app, so a
 * song or an audiobook keeps playing while the member moves between pages. It plays either a
 * queue of songs or one audiobook, never both.
 */
export interface MusicPlayer {
  queue: LibraryTrack[]
  index: number
  current: LibraryTrack | null
  /** The audiobook that is loaded instead of songs (book.html's mini player). */
  book: AudiobookPlayback | null
  playing: boolean
  position: number
  duration: number
  volume: number
  /** Playback speed: 1, 1.25, 1.5… */
  rate: number
  sleep: SleepTimer
  /** Plays these tracks from `start`; `shuffle` plays them in a random order instead. */
  play(tracks: LibraryTrack[], start?: number, options?: { shuffle?: boolean }): void
  /** Plays an audiobook from a part and second, such as where the member stopped listening. */
  playBook(session: AudiobookSession, from?: { part: number; seconds: number }): void
  toggle(): void
  next(): void
  previous(): void
  jump(index: number): void
  seek(seconds: number): void
  /** Moves by `delta` seconds within the current file: −15 and +30 in an audiobook. */
  skip(delta: number): void
  /** Plays a chapter of the loaded audiobook from its start. */
  playChapter(index: number): void
  setVolume(volume: number): void
  setRate(rate: number): void
  setSleep(timer: SleepTimerChoice): void
  close(): void
}

/** An audiobook as the player loads it: its parts (files) and its chapters across them. */
export interface AudiobookSession {
  bookKey: string
  title: string
  author: string | null
  coverUrl: string | null
  parts: Array<{ fileId: string; title: string; streamUrl: string }>
  /** In listening order. A part without inner chapters is one chapter. */
  chapters: AudiobookChapter[]
  /** Called while it plays and when it pauses, to keep the member's place. */
  onProgress?: (progress: AudiobookProgress) => void
}

export interface AudiobookChapter {
  title: string
  part: number
  /** Seconds into its part. */
  start: number
}

export interface AudiobookProgress {
  fileId: string
  seconds: number
  /** 0–1 through the whole book, estimated by parts when their lengths are unknown. */
  fraction: number
  chapter: string
}

export interface AudiobookPlayback {
  session: AudiobookSession
  part: number
  /** The chapter playing now. */
  chapter: number
}

export type SleepTimerChoice = { kind: 'off' } | { kind: 'minutes'; minutes: number } | { kind: 'chapter' }
export type SleepTimer = { kind: 'off' } | { kind: 'at'; endsAt: number } | { kind: 'chapter' }

export const PLAYBACK_RATES = [0.8, 1, 1.25, 1.5, 1.75, 2] as const

const MusicPlayerContext = createContext<MusicPlayer | null>(null)

/** A track that has played this long goes back to its start, not to the previous one. */
const RESTART_AFTER_SECONDS = 3
/** How often a playing audiobook's place is saved. */
const SAVE_EVERY_MS = 15_000

export function MusicPlayerProvider({ children }: { children: ReactNode }) {
  const audio = useRef<HTMLAudioElement | null>(null)
  const [queue, setQueue] = useState<LibraryTrack[]>([])
  const [index, setIndex] = useState(0)
  const [session, setSession] = useState<AudiobookSession | null>(null)
  const [part, setPart] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [position, setPosition] = useState(0)
  const [duration, setDuration] = useState(0)
  const [volume, setVolumeState] = useState(1)
  const [rate, setRateState] = useState(1)
  const [sleep, setSleepState] = useState<SleepTimer>({ kind: 'off' })
  // Bumped by play(), so choosing the track that is already loaded starts it again.
  const [loads, setLoads] = useState(0)
  // Where a newly loaded audiobook part starts.
  const startAt = useRef(0)
  const current = session ? null : (queue[index] ?? null)
  const source = session ? (session.parts[part]?.streamUrl ?? null) : (current?.streamUrl ?? null)
  const sourceRef = useRef({ source, durationMs: current?.durationMs ?? null })
  sourceRef.current = { source, durationMs: current?.durationMs ?? null }

  // A new current track or audiobook part loads and plays.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `loads` restarts the same source on purpose
  useEffect(() => {
    const element = audio.current
    const { source: src, durationMs } = sourceRef.current
    if (!element) return
    if (!src) {
      element.pause()
      element.removeAttribute('src')
      return
    }
    element.src = src
    element.defaultPlaybackRate = rate
    element.playbackRate = rate
    const at = startAt.current
    startAt.current = 0
    if (at > 0) element.currentTime = at
    setPosition(at)
    setDuration((durationMs ?? 0) / 1000)
    void element.play().catch(() => setPlaying(false))
  }, [source, loads])

  const chapter = session ? chapterAt(session.chapters, part, position) : 0

  // Keep the member's place in the audiobook while it plays, and when it stops.
  const progressRef = useRef<AudiobookProgress | null>(null)
  progressRef.current = session ? progressOf(session, part, chapter, position, duration) : null
  const save = useCallback(() => {
    const progress = progressRef.current
    // Only this book's own place: a cleanup can run after another book has loaded.
    if (!session?.onProgress || !progress) return
    if (session.parts.some((item) => item.fileId === progress.fileId)) session.onProgress(progress)
  }, [session])
  useEffect(() => {
    if (!session || !playing) return
    const timer = window.setInterval(save, SAVE_EVERY_MS)
    return () => {
      window.clearInterval(timer)
      save()
    }
  }, [session, playing, save])

  // The sleep timer pauses at its time, or at the end of the chapter that was playing.
  const sleepChapter = useRef<number | null>(null)
  useEffect(() => {
    if (sleep.kind !== 'at') return
    const wait = Math.max(0, sleep.endsAt - Date.now())
    const timer = window.setTimeout(() => {
      audio.current?.pause()
      setSleepState({ kind: 'off' })
    }, wait)
    return () => window.clearTimeout(timer)
  }, [sleep])
  useEffect(() => {
    if (sleep.kind !== 'chapter') {
      sleepChapter.current = null
      return
    }
    if (sleepChapter.current === null) sleepChapter.current = chapter
    else if (chapter !== sleepChapter.current) {
      audio.current?.pause()
      setSleepState({ kind: 'off' })
    }
  }, [sleep, chapter])

  const play = useCallback((tracks: LibraryTrack[], start = 0, options?: { shuffle?: boolean }) => {
    if (tracks.length === 0) return
    const ordered = options?.shuffle ? shuffled(tracks) : tracks
    setSession(null)
    setQueue(ordered)
    setIndex(options?.shuffle ? 0 : Math.min(Math.max(start, 0), ordered.length - 1))
    setLoads((value) => value + 1)
  }, [])

  const playBook = useCallback((next: AudiobookSession, from?: { part: number; seconds: number }) => {
    if (next.parts.length === 0) return
    setQueue([])
    setIndex(0)
    setSession(next)
    setPart(Math.min(Math.max(from?.part ?? 0, 0), next.parts.length - 1))
    startAt.current = Math.max(0, from?.seconds ?? 0)
    setLoads((value) => value + 1)
  }, [])

  const toPart = useCallback(
    (target: number, seconds: number) => {
      const element = audio.current
      if (target === part && element) {
        element.currentTime = seconds
        setPosition(seconds)
        if (element.paused) void element.play().catch(() => setPlaying(false))
        return
      }
      startAt.current = seconds
      setPart(target)
    },
    [part],
  )

  const next = useCallback(() => {
    if (session) {
      if (part + 1 < session.parts.length) toPart(part + 1, 0)
      else audio.current?.pause()
      return
    }
    setIndex((value) => {
      if (value + 1 < queue.length) return value + 1
      audio.current?.pause()
      return value
    })
  }, [queue.length, session, part, toPart])

  const previous = useCallback(() => {
    const element = audio.current
    if (session) {
      const here = session.chapters[chapter]
      const elapsed = here ? position - here.start : position
      const target = elapsed > RESTART_AFTER_SECONDS || chapter === 0 ? chapter : chapter - 1
      const to = session.chapters[target]
      if (to) toPart(to.part, to.start)
      return
    }
    if (element && element.currentTime > RESTART_AFTER_SECONDS) {
      element.currentTime = 0
      return
    }
    setIndex((value) => Math.max(0, value - 1))
  }, [session, chapter, position, toPart])

  const value = useMemo<MusicPlayer>(
    () => ({
      queue,
      index,
      current,
      book: session ? { session, part, chapter } : null,
      playing,
      position,
      duration,
      volume,
      rate,
      sleep,
      play,
      playBook,
      next,
      previous,
      toggle() {
        const element = audio.current
        if (!element || !source) return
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
      skip(delta) {
        const element = audio.current
        if (!element) return
        const end = Number.isFinite(element.duration) ? element.duration : duration
        const target = Math.max(0, Math.min(end || Number.POSITIVE_INFINITY, element.currentTime + delta))
        element.currentTime = target
        setPosition(target)
      },
      playChapter(target) {
        const to = session?.chapters[target]
        if (to) toPart(to.part, to.start)
      },
      setVolume(level) {
        const clamped = Math.min(1, Math.max(0, level))
        if (audio.current) audio.current.volume = clamped
        setVolumeState(clamped)
      },
      setRate(next) {
        if (audio.current) {
          audio.current.defaultPlaybackRate = next
          audio.current.playbackRate = next
        }
        setRateState(next)
      },
      setSleep(choice) {
        if (choice.kind === 'minutes') setSleepState({ kind: 'at', endsAt: Date.now() + choice.minutes * 60_000 })
        else setSleepState(choice)
      },
      close() {
        save()
        setQueue([])
        setIndex(0)
        setSession(null)
        setPlaying(false)
        setSleepState({ kind: 'off' })
      },
    }),
    [
      queue,
      index,
      current,
      session,
      part,
      chapter,
      source,
      playing,
      position,
      duration,
      volume,
      rate,
      sleep,
      play,
      playBook,
      next,
      previous,
      toPart,
      save,
    ],
  )

  return (
    <MusicPlayerContext.Provider value={value}>
      {children}
      {/* biome-ignore lint/a11y/useMediaCaption: songs and audiobooks have no captions; the mini player is the control surface */}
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

/** The chapter a second of a part falls in: the last one that starts at or before it. */
export function chapterAt(chapters: readonly AudiobookChapter[], part: number, seconds: number): number {
  let found = 0
  for (let i = 0; i < chapters.length; i += 1) {
    const chapter = chapters[i]
    if (chapter.part < part || (chapter.part === part && chapter.start <= seconds + 0.25)) found = i
    else break
  }
  return found
}

/** Where the member is, for saving: the part's file and second, and a share of the whole book. */
export function progressOf(
  session: AudiobookSession,
  part: number,
  chapter: number,
  seconds: number,
  duration: number,
): AudiobookProgress {
  const within = duration > 0 ? Math.min(1, seconds / duration) : 0
  return {
    fileId: session.parts[part]?.fileId ?? '',
    seconds: Math.round(seconds * 10) / 10,
    fraction: Math.min(1, (part + within) / Math.max(1, session.parts.length)),
    chapter: session.chapters[chapter]?.title ?? session.parts[part]?.title ?? '',
  }
}

function shuffled<T>(items: T[]): T[] {
  const copy = [...items]
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy
}
