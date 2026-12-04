import type { ExternalSubtitle, PlaybackState } from '@shared/types'
import { useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft,
  Captions,
  Check,
  ChevronsRight,
  Download,
  ListVideo,
  LoaderCircle,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  SkipForward,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react'
import {
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { type PlaybackTitle, reportPlayback } from '@/lib/api'
import { formatClock } from '@/lib/players'
import { queryKeys } from '@/lib/query-keys'
import { cn } from '@/lib/utils'
import {
  bufferedShares,
  clampShare,
  commandForKey,
  inIntro,
  NEXT_UP_COUNTDOWN_SECONDS,
  nextInCycle,
  nextUpStart,
  type PlayerCommand,
  REPORT_INTERVAL_MS,
  SEEK_STEP_SECONDS,
} from './player-model'

export interface NextEpisode {
  /** "Episode 4 · Who Is Alive?" */
  label: string
  stillUrl: string | null
  href: string
}

export interface EpisodeEntry {
  episodeNumber: number
  label: string
  href: string | null
  current: boolean
}

interface WebPlayerProps {
  src: string
  /** The film's or series' name. */
  title: string
  /** For an episode: "Season 1 · Episode 3 · Half Loop". */
  subtitle?: string
  poster?: string | null
  /** Where progress is saved; null for a title the media server does not track. */
  playbackTitle: PlaybackTitle | null
  playback: PlaybackState | null
  subtitles: readonly ExternalSubtitle[]
  /** Set while the title still downloads (play while downloading). */
  live?: { progress: number | null } | null
  next?: NextEpisode | null
  episodes?: readonly EpisodeEntry[]
  /** Where Back goes. */
  backHref: string
}

type Panel = 'tracks' | 'episodes' | null

interface TrackChoice {
  /** "off", or the text track's index in video.textTracks. */
  key: string
  label: string
  note: string | null
  language: string
}

interface AudioChoice {
  index: number
  label: string
  note: string | null
  enabled: boolean
}

// The browser's audio track list (Safari; Chromium behind a flag). Not in the DOM typings.
interface AudioTrackLike {
  enabled: boolean
  label: string
  language: string
  kind: string
}
interface AudioTrackListLike {
  length: number
  [index: number]: AudioTrackLike
  addEventListener?(type: string, listener: () => void): void
  removeEventListener?(type: string, listener: () => void): void
}

const HIDE_CONTROLS_MS = 3_000

/**
 * The web player (docs/redesign/prototypes/player.html): the video fills the screen, with
 * scrubbing and a frame preview, audio and subtitle tracks (stored subtitles as WebVTT), resume
 * from the shared play state, skip intro and next episode for series, keyboard control, and play
 * while downloading. Progress is saved to the play state Jellyfin clients share.
 */
export function WebPlayer({
  src,
  title,
  subtitle,
  poster,
  playbackTitle,
  playback,
  subtitles,
  live,
  next,
  episodes,
  backHref,
}: WebPlayerProps) {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const rootRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [waiting, setWaiting] = useState(true)
  const [failed, setFailed] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(playback?.durationSeconds ?? 0)
  const [buffered, setBuffered] = useState<Array<[number, number]>>([])
  const [volume, setVolume] = useState(1)
  const [muted, setMuted] = useState(false)
  const [panel, setPanel] = useState<Panel>(null)
  const [controlsVisible, setControlsVisible] = useState(true)
  const [fullscreen, setFullscreen] = useState(false)
  const [textTracks, setTextTracks] = useState<TrackChoice[]>([])
  const [textTrack, setTextTrack] = useState('off')
  const [audioTracks, setAudioTracks] = useState<AudioChoice[]>([])
  const [nextDismissed, setNextDismissed] = useState(false)
  const [countdown, setCountdown] = useState<number | null>(null)
  const hideTimer = useRef<number | null>(null)
  const resumed = useRef(false)
  const pickedSubtitle = useRef(false)

  const video = () => videoRef.current

  // ── Saving progress ─────────────────────────────────────────────────────
  // The last place and length seen, kept outside React so the report on closing still has them
  // after the video element is gone.
  const position = useRef({ time: 0, duration: Number.NaN })
  const report = useCallback(
    (stopped: boolean, keepalive = false) => {
      const element = videoRef.current
      if (element) {
        position.current = {
          time: element.ended ? element.duration : element.currentTime,
          duration: element.duration,
        }
      }
      const { time: at, duration: length } = position.current
      if (!playbackTitle || !resumed.current || !Number.isFinite(at) || at <= 0) return
      void reportPlayback(
        playbackTitle,
        { positionSeconds: at, durationSeconds: Number.isFinite(length) ? length : null, stopped },
        { keepalive },
      ).catch(() => undefined)
    },
    [playbackTitle],
  )

  useEffect(() => {
    if (!playing) return
    const timer = window.setInterval(() => report(false), REPORT_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [playing, report])

  useEffect(() => {
    const onHide = () => report(true, true)
    window.addEventListener('pagehide', onHide)
    return () => {
      window.removeEventListener('pagehide', onHide)
      report(true, true)
      void queryClient.invalidateQueries({ queryKey: queryKeys.playback.root })
      void queryClient.invalidateQueries({ queryKey: queryKeys.library.root })
    }
  }, [report, queryClient])

  // ── Tracks ──────────────────────────────────────────────────────────────
  const readTracks = useCallback(() => {
    const element = videoRef.current
    if (!element) return
    const choices: TrackChoice[] = [{ key: 'off', label: t('playerSubtitlesOff'), note: null, language: '' }]
    const textList = element.textTracks ?? []
    for (let index = 0; index < textList.length; index++) {
      const track = textList[index]
      if (track.kind !== 'subtitles' && track.kind !== 'captions') continue
      const stored = subtitles.find((candidate) => `subtitle-${candidate.id}` === track.id)
      choices.push({
        key: String(index),
        label: track.label || languageName(track.language, i18n.language) || t('playerTrackUnnamed'),
        note: stored
          ? t('playerSubtitleExternal', { format: stored.format.toUpperCase() })
          : t('playerSubtitleEmbedded'),
        language: track.language,
      })
    }
    setTextTracks(choices)
    // The chosen track is "hidden": its cues are drawn by the player, above the controls.
    const showing = choices.find((choice) => choice.key !== 'off' && textList[Number(choice.key)]?.mode !== 'disabled')
    setTextTrack(showing?.key ?? 'off')

    const list = (element as HTMLVideoElement & { audioTracks?: AudioTrackListLike }).audioTracks
    const audio: AudioChoice[] = []
    if (list) {
      for (let index = 0; index < list.length; index++) {
        const track = list[index]
        audio.push({
          index,
          label:
            track.label || languageName(track.language, i18n.language) || t('playerTrackNumber', { number: index + 1 }),
          note: track.kind === 'commentary' ? t('playerAudioCommentary') : null,
          enabled: track.enabled,
        })
      }
    }
    setAudioTracks(audio)
  }, [subtitles, t, i18n.language])

  const selectTextTrack = useCallback((key: string) => {
    const element = videoRef.current
    if (!element) return
    for (let index = 0; index < element.textTracks.length; index++) {
      const track = element.textTracks[index]
      if (track.kind !== 'subtitles' && track.kind !== 'captions') continue
      track.mode = String(index) === key ? 'hidden' : 'disabled'
    }
    setTextTrack(key)
  }, [])

  // The chosen subtitle's current lines, drawn above the control bar rather than under it.
  const [cueLines, setCueLines] = useState<string[]>([])
  useEffect(() => {
    const track = textTrack === 'off' ? undefined : videoRef.current?.textTracks?.[Number(textTrack)]
    if (!track) {
      setCueLines([])
      return
    }
    const onCueChange = () => {
      const lines: string[] = []
      const active = track.activeCues
      for (let index = 0; index < (active?.length ?? 0); index++) {
        const cue = active?.[index] as VTTCue | undefined
        if (cue?.text) lines.push(cue.text.replace(/<[^>]+>/g, ''))
      }
      setCueLines(lines)
    }
    onCueChange()
    track.addEventListener?.('cuechange', onCueChange)
    return () => track.removeEventListener?.('cuechange', onCueChange)
  }, [textTrack])

  const selectAudioTrack = (index: number) => {
    const list = (videoRef.current as (HTMLVideoElement & { audioTracks?: AudioTrackListLike }) | null)?.audioTracks
    if (!list) return
    for (let position = 0; position < list.length; position++) list[position].enabled = position === index
    readTracks()
  }

  // The stored subtitle the file marks as default, else one in the reader's language.
  useEffect(() => {
    if (pickedSubtitle.current || textTracks.length <= 1) return
    pickedSubtitle.current = true
    const element = videoRef.current
    if (!element) return
    const preferred =
      subtitles.find((candidate) => candidate.isDefault || candidate.isForced) ??
      subtitles.find((candidate) => matchesLanguage(candidate.language, i18n.language))
    if (!preferred) return
    for (let index = 0; index < element.textTracks.length; index++) {
      if (element.textTracks[index].id === `subtitle-${preferred.id}`) selectTextTrack(String(index))
    }
  }, [textTracks, subtitles, i18n.language, selectTextTrack])

  useEffect(() => {
    const element = videoRef.current
    if (!element) return
    // Not every engine (jsdom among them) lets a track list be listened to.
    const tracks = element.textTracks as TextTrackList | undefined
    tracks?.addEventListener?.('addtrack', readTracks)
    tracks?.addEventListener?.('removetrack', readTracks)
    const audio = (element as HTMLVideoElement & { audioTracks?: AudioTrackListLike }).audioTracks
    audio?.addEventListener?.('addtrack', readTracks)
    audio?.addEventListener?.('change', readTracks)
    readTracks()
    return () => {
      tracks?.removeEventListener?.('addtrack', readTracks)
      tracks?.removeEventListener?.('removetrack', readTracks)
      audio?.removeEventListener?.('addtrack', readTracks)
      audio?.removeEventListener?.('change', readTracks)
    }
  }, [readTracks])

  // ── Controls ────────────────────────────────────────────────────────────
  const showControls = useCallback(() => {
    setControlsVisible(true)
    if (hideTimer.current) window.clearTimeout(hideTimer.current)
    hideTimer.current = window.setTimeout(() => setControlsVisible(false), HIDE_CONTROLS_MS)
  }, [])
  useEffect(
    () => () => {
      if (hideTimer.current) window.clearTimeout(hideTimer.current)
    },
    [],
  )

  const togglePlay = useCallback(() => {
    const element = videoRef.current
    if (!element) return
    if (element.paused || element.ended) void element.play().catch(() => undefined)
    else element.pause()
  }, [])

  const seekTo = useCallback((seconds: number) => {
    const element = videoRef.current
    if (!element) return
    const end = Number.isFinite(element.duration) ? element.duration : seconds
    element.currentTime = Math.min(Math.max(0, seconds), end)
    setTime(element.currentTime)
  }, [])

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
    else void rootRef.current?.requestFullscreen?.().catch(() => undefined)
  }, [])

  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])

  const intro = playback?.intro ?? null
  const showSkip = inIntro(time, intro)
  const nextAt = next ? nextUpStart(duration, playback?.credits ?? null) : null
  const showNext = Boolean(next) && nextAt !== null && time >= nextAt && !nextDismissed

  const goNext = useCallback(() => {
    if (!next) return
    report(true, true)
    navigate(next.href, { replace: true })
  }, [next, navigate, report])

  // The next-episode card counts down, then plays the next episode unless it was dismissed.
  useEffect(() => {
    if (!showNext) {
      setCountdown(null)
      return
    }
    setCountdown(NEXT_UP_COUNTDOWN_SECONDS)
    const timer = window.setInterval(() => {
      setCountdown((value) => (value === null ? null : value - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [showNext])
  useEffect(() => {
    if (countdown !== null && countdown <= 0) goNext()
  }, [countdown, goNext])

  const runCommand = useCallback(
    (command: PlayerCommand) => {
      const element = videoRef.current
      if (!element) return
      switch (command.type) {
        case 'toggle-play':
          togglePlay()
          break
        case 'seek-by':
          seekTo(element.currentTime + command.seconds)
          break
        case 'volume-by': {
          const value = Math.min(1, Math.max(0, element.volume + command.delta))
          element.volume = value
          element.muted = value === 0
          break
        }
        case 'toggle-mute':
          element.muted = !element.muted
          break
        case 'toggle-fullscreen':
          toggleFullscreen()
          break
        case 'cycle-subtitles':
          selectTextTrack(
            nextInCycle(
              textTracks.map((choice) => choice.key),
              textTrack,
            ),
          )
          break
        case 'next-episode':
          goNext()
          break
        case 'skip-intro':
          if (intro && inIntro(element.currentTime, intro)) seekTo(intro.end)
          break
        case 'escape':
          if (panel) setPanel(null)
          break
      }
      showControls()
    },
    [togglePlay, seekTo, toggleFullscreen, selectTextTrack, textTracks, textTrack, goNext, intro, panel, showControls],
  )

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
      const command = commandForKey(event)
      if (!command) return
      // Space on a focused button would press it as well.
      event.preventDefault()
      runCommand(command)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [runCommand])

  // ── Video events ────────────────────────────────────────────────────────
  const onLoadedMetadata = () => {
    const element = video()
    if (!element) return
    if (Number.isFinite(element.duration)) setDuration(element.duration)
    if (!resumed.current) {
      resumed.current = true
      const position = playback?.positionSeconds ?? 0
      if (position > 0 && (!Number.isFinite(element.duration) || position < element.duration - 5)) {
        element.currentTime = position
      }
    }
    readTracks()
  }

  const onProgress = () => {
    const element = video()
    if (element) setBuffered(bufferedShares(element.buffered, element.duration))
  }

  const onEnded = () => {
    report(true)
    if (next && !nextDismissed) goNext()
  }

  const volumeIcon = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2
  const VolumeIcon = volumeIcon
  const currentSubtitle = textTracks.find((choice) => choice.key === textTrack && choice.key !== 'off')
  const chromeVisible = controlsVisible || !playing || panel !== null || failed
  const share = duration ? clampShare(time / duration) : 0

  return (
    <div
      ref={rootRef}
      data-theme="dark"
      className={cn('fixed inset-0 z-50 overflow-hidden bg-shade text-ink', !chromeVisible && 'cursor-none')}
      onPointerMove={showControls}
      onPointerDown={showControls}
    >
      {/* biome-ignore lint/a11y/useMediaCaption: stored subtitles are added as tracks below when the file has any */}
      <video
        ref={videoRef}
        src={src}
        poster={poster ?? undefined}
        autoPlay
        playsInline
        preload="auto"
        aria-label={subtitle ? `${title} · ${subtitle}` : title}
        className="absolute inset-0 size-full object-contain"
        onClick={togglePlay}
        onDoubleClick={toggleFullscreen}
        onLoadedMetadata={onLoadedMetadata}
        onDurationChange={() => {
          const element = video()
          if (element && Number.isFinite(element.duration)) setDuration(element.duration)
        }}
        onTimeUpdate={() => {
          const element = video()
          if (!element) return
          position.current = { time: element.currentTime, duration: element.duration }
          setTime(element.currentTime)
        }}
        onProgress={onProgress}
        onPlay={() => setPlaying(true)}
        onPause={() => {
          setPlaying(false)
          report(false)
        }}
        onPlaying={() => {
          setWaiting(false)
          setFailed(false)
        }}
        onWaiting={() => setWaiting(true)}
        onCanPlay={() => setWaiting(false)}
        onEnded={onEnded}
        onError={() => {
          setFailed(true)
          setWaiting(false)
        }}
        onVolumeChange={() => {
          const element = video()
          if (!element) return
          setVolume(element.volume)
          setMuted(element.muted)
        }}
      >
        {subtitles.map((track) => (
          <track
            key={track.id}
            id={`subtitle-${track.id}`}
            kind="subtitles"
            src={track.links.vtt}
            srcLang={track.language === 'und' ? undefined : track.language}
            label={track.label}
          />
        ))}
      </video>

      <div
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,color-mix(in_srgb,var(--shade)_65%,transparent),color-mix(in_srgb,var(--shade)_0%,transparent)_22%,color-mix(in_srgb,var(--shade)_0%,transparent)_62%,color-mix(in_srgb,var(--shade)_80%,transparent))] transition-opacity duration-300',
          !chromeVisible && 'opacity-0',
        )}
      />

      {waiting && !failed ? (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <LoaderCircle className="size-10 animate-spin text-ink-2" aria-label={t('watchPreparing')} />
        </div>
      ) : null}
      {failed ? (
        <div className="absolute inset-0 grid place-items-center p-6">
          <p role="alert" className="max-w-md rounded-xl bg-ground-raise/92 px-5 py-4 text-center text-ink-2">
            {t('playerFailed')}
          </p>
        </div>
      ) : null}

      {cueLines.length > 0 ? (
        <div
          aria-live="off"
          className={cn(
            'pointer-events-none absolute inset-x-0 flex flex-col items-center gap-1 px-6 text-center transition-[bottom] duration-300',
            chromeVisible ? 'bottom-[120px]' : 'bottom-12',
          )}
        >
          {cueLines.map((line, index) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: a cue's lines have no identity of their own
              key={index}
              className="whitespace-pre-line rounded-md bg-shade/55 px-3 py-1 font-semibold text-[clamp(18px,2.2vw,30px)] text-ink leading-snug [text-shadow:0_1px_3px_color-mix(in_srgb,var(--shade)_80%,transparent)]"
            >
              {line}
            </span>
          ))}
        </div>
      ) : null}

      <div className={cn('transition-opacity duration-300', !chromeVisible && 'pointer-events-none opacity-0')}>
        {/* Top bar */}
        <div className="absolute inset-x-0 top-0 flex items-center gap-4 px-4 py-[22px] sm:px-7">
          <Link to={backHref} replace aria-label={t('back')} className={ghostClassName}>
            <ArrowLeft className="size-5" strokeWidth={1.8} aria-hidden="true" />
          </Link>
          <div className="min-w-0">
            <b className="block truncate font-bold text-[17px]">{title}</b>
            {subtitle ? <span className="block truncate text-[14px] text-ink-2">{subtitle}</span> : null}
          </div>
          {live ? (
            <span className="ml-auto inline-flex h-[26px] shrink-0 items-center gap-1.5 rounded-[7px] bg-in-flight/16 px-2.5 font-bold text-[12px] text-in-flight">
              <Download className="size-3.5" strokeWidth={2} aria-hidden="true" />
              {live.progress === null
                ? t('playerLiveArriving')
                : t('playerLiveProgress', { percent: Math.floor(live.progress * 100) })}
            </span>
          ) : null}
        </div>

        {/* Center */}
        <div className="absolute top-1/2 left-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center gap-10 sm:gap-14">
          <button
            type="button"
            aria-label={t('playerBack10', { seconds: SEEK_STEP_SECONDS })}
            className={cn(ghostClassName, 'size-16')}
            onClick={() => runCommand({ type: 'seek-by', seconds: -SEEK_STEP_SECONDS })}
          >
            <RotateCcw className="size-[26px]" strokeWidth={1.8} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={playing ? t('playerPause') : t('playerPlay')}
            className={cn(ghostClassName, 'size-[84px] bg-ink/16')}
            onClick={togglePlay}
          >
            {playing ? (
              <Pause className="size-[34px] fill-current" aria-hidden="true" />
            ) : (
              <Play className="size-[34px] fill-current" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            aria-label={t('playerForward10', { seconds: SEEK_STEP_SECONDS })}
            className={cn(ghostClassName, 'size-16')}
            onClick={() => runCommand({ type: 'seek-by', seconds: SEEK_STEP_SECONDS })}
          >
            <RotateCw className="size-[26px]" strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>

        {/* Bottom */}
        <div className="absolute inset-x-0 bottom-0 px-4 pb-[22px] sm:px-7">
          <ScrubBar
            src={src}
            duration={duration}
            share={share}
            buffered={buffered}
            live={Boolean(live)}
            marks={[intro?.end ?? null, nextAt ?? null]}
            onSeek={seekTo}
          />
          <div className="mt-1.5 flex items-center gap-1.5">
            <ControlButton label={playing ? t('playerPause') : t('playerPlay')} onClick={togglePlay}>
              {playing ? (
                <Pause className="fill-current" aria-hidden="true" />
              ) : (
                <Play className="fill-current" aria-hidden="true" />
              )}
            </ControlButton>
            {next ? (
              <ControlButton label={t('playerNextEpisode')} onClick={goNext}>
                <SkipForward aria-hidden="true" />
              </ControlButton>
            ) : null}
            <div className="group/volume flex items-center">
              <ControlButton
                label={muted ? t('playerUnmute') : t('playerMute')}
                onClick={() => runCommand({ type: 'toggle-mute' })}
              >
                <VolumeIcon aria-hidden="true" />
              </ControlButton>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                aria-label={t('playerVolume')}
                onChange={(event) => {
                  const element = video()
                  if (!element) return
                  element.volume = Number(event.target.value)
                  element.muted = element.volume === 0
                }}
                className="w-0 accent-[var(--brand)] opacity-0 transition-all duration-200 focus-visible:w-24 focus-visible:opacity-100 group-hover/volume:w-24 group-hover/volume:opacity-100"
              />
            </div>
            <span className="mx-2.5 font-semibold text-[14px] tabular-nums">
              {formatClock(time)} <span className="text-ink-2">/ {formatClock(duration)}</span>
            </span>
            <span className="flex-1" />
            <ControlButton
              label={t('playerTracks')}
              pressed={panel === 'tracks'}
              onClick={() => setPanel((open) => (open === 'tracks' ? null : 'tracks'))}
              wide
            >
              <Captions aria-hidden="true" />
              <span className="max-sm:hidden">{currentSubtitle?.label ?? t('playerSubtitlesOff')}</span>
            </ControlButton>
            {episodes && episodes.length > 0 ? (
              <ControlButton
                label={t('playerEpisodes')}
                pressed={panel === 'episodes'}
                onClick={() => setPanel((open) => (open === 'episodes' ? null : 'episodes'))}
              >
                <ListVideo aria-hidden="true" />
              </ControlButton>
            ) : null}
            {typeof document !== 'undefined' && document.pictureInPictureEnabled ? (
              <ControlButton
                label={t('playerPictureInPicture')}
                onClick={() => {
                  if (document.pictureInPictureElement) void document.exitPictureInPicture().catch(() => undefined)
                  else
                    void video()
                      ?.requestPictureInPicture()
                      .catch(() => undefined)
                }}
              >
                <PictureInPicture2 aria-hidden="true" />
              </ControlButton>
            ) : null}
            <ControlButton
              label={fullscreen ? t('playerExitFullscreen') : t('playerFullscreen')}
              onClick={toggleFullscreen}
            >
              {fullscreen ? <Minimize aria-hidden="true" /> : <Maximize aria-hidden="true" />}
            </ControlButton>
          </div>
        </div>
      </div>

      {showSkip && intro && !showNext ? (
        <button
          type="button"
          onClick={() => seekTo(intro.end)}
          className="absolute right-4 bottom-[118px] flex h-[46px] items-center gap-2 rounded-[10px] border border-ink/25 bg-brand-ink/72 px-5 font-bold text-[15px] backdrop-blur-[12px] transition-colors hover:bg-brand hover:text-brand-ink sm:right-7"
        >
          {t('playerSkipIntro')}
          <ChevronsRight className="size-5" aria-hidden="true" />
        </button>
      ) : null}

      {panel === 'tracks' ? (
        <TracksPanel
          audio={audioTracks}
          text={textTracks}
          selectedText={textTrack}
          onAudio={selectAudioTrack}
          onText={selectTextTrack}
        />
      ) : null}
      {panel === 'episodes' && episodes ? <EpisodesPanel episodes={episodes} /> : null}

      {showNext && next ? (
        <section
          aria-label={t('playerNextEpisode')}
          className="absolute right-4 bottom-[110px] w-[min(380px,calc(100vw-2rem))] overflow-hidden rounded-[14px] border border-line bg-ground-raise/92 shadow-[0_20px_60px_color-mix(in_srgb,var(--shadow)_60%,transparent)] backdrop-blur-[20px] sm:right-7"
        >
          <div className="relative aspect-video bg-ground-raise">
            {next.stillUrl ? <img src={next.stillUrl} alt="" className="block size-full object-cover" /> : null}
            {countdown !== null ? (
              <div className="absolute inset-x-0 bottom-0 h-1 bg-ink/20">
                <i
                  className="block h-full bg-brand transition-[width] duration-1000 ease-linear"
                  style={{ width: `${(1 - countdown / NEXT_UP_COUNTDOWN_SECONDS) * 100}%` }}
                />
              </div>
            ) : null}
          </div>
          <div className="px-4 py-3.5">
            <small className="font-bold text-[12px] text-ink-3">
              {countdown !== null
                ? t('playerNextCountdown', { seconds: Math.max(0, countdown) })
                : t('playerNextEpisode')}
            </small>
            <b className="mt-1 block text-[15px]">{next.label}</b>
          </div>
          <div className="flex gap-2 px-4 pb-4">
            <button
              type="button"
              onClick={() => setNextDismissed(true)}
              className="flex h-10 flex-1 items-center justify-center rounded-[9px] bg-glass font-bold text-[14px]"
            >
              {t('playerWatchCredits')}
            </button>
            <button
              type="button"
              onClick={goNext}
              className="flex h-10 flex-1 items-center justify-center gap-2 rounded-[9px] bg-brand font-bold text-[14px] text-brand-ink"
            >
              <Play className="size-4 fill-current" aria-hidden="true" />
              {t('playerPlayNext')}
            </button>
          </div>
        </section>
      ) : null}
    </div>
  )
}

const ghostClassName =
  'grid size-11 shrink-0 place-items-center rounded-full bg-shade/35 backdrop-blur-[10px] transition-colors hover:bg-ink/16 focus-visible:outline-2 focus-visible:outline-brand'

function ControlButton({
  label,
  onClick,
  pressed,
  wide,
  children,
}: {
  label: string
  onClick: () => void
  pressed?: boolean
  wide?: boolean
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'inline-flex h-10 min-w-10 items-center justify-center gap-2 rounded-[9px] px-2.5 font-semibold text-[14px] transition-colors hover:bg-ink/12 focus-visible:outline-2 focus-visible:outline-brand [&_svg]:size-5',
        pressed && 'bg-ink/14',
        wide && 'px-3',
      )}
    >
      {children}
    </button>
  )
}

/**
 * The scrub bar: played and buffered stretches (amber while the title downloads), markers for the
 * end of the opening and the start of the credits, and a frame preview where the pointer is.
 */
function ScrubBar({
  src,
  duration,
  share,
  buffered,
  live,
  marks,
  onSeek,
}: {
  src: string
  duration: number
  share: number
  buffered: Array<[number, number]>
  live: boolean
  marks: Array<number | null>
  onSeek: (seconds: number) => void
}) {
  const { t } = useTranslation()
  const barRef = useRef<HTMLDivElement>(null)
  const previewRef = useRef<HTMLVideoElement>(null)
  const [hover, setHover] = useState<number | null>(null)
  const [dragging, setDragging] = useState(false)
  const lastPreview = useRef(0)

  const shareAt = (event: ReactPointerEvent) => {
    const rect = barRef.current?.getBoundingClientRect()
    if (!rect || rect.width === 0) return 0
    return clampShare((event.clientX - rect.left) / rect.width)
  }

  // The preview frame seeks a second, silent copy of the video, a few times a second at most.
  // While the title downloads it shows the time only, so hovering does not pull far pieces.
  useEffect(() => {
    if (hover === null || live || !duration) return
    const now = Date.now()
    if (now - lastPreview.current < 200) return
    lastPreview.current = now
    const preview = previewRef.current
    if (preview) preview.currentTime = hover * duration
  }, [hover, live, duration])

  const markShares = useMemo(
    () =>
      duration ? marks.filter((mark): mark is number => mark !== null).map((mark) => clampShare(mark / duration)) : [],
    [marks, duration],
  )

  return (
    <div
      ref={barRef}
      role="slider"
      tabIndex={0}
      aria-label={t('playerSeek')}
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(share * duration)}
      aria-valuetext={formatClock(share * duration)}
      className="group/scrub relative flex h-[22px] cursor-pointer items-center outline-none"
      onPointerMove={(event) => {
        const value = shareAt(event)
        setHover(value)
        if (dragging) onSeek(value * duration)
      }}
      onPointerLeave={() => {
        if (!dragging) setHover(null)
      }}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId)
        setDragging(true)
        onSeek(shareAt(event) * duration)
      }}
      onPointerUp={(event) => {
        event.currentTarget.releasePointerCapture(event.pointerId)
        setDragging(false)
      }}
      onKeyDown={(event) => {
        // The page's arrow keys seek already; keep them from scrolling.
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') event.preventDefault()
      }}
    >
      <div className="relative h-1 w-full rounded-sm bg-ink/22 transition-[height] duration-200 group-hover/scrub:h-[7px]">
        {buffered.map(([start, end]) => (
          <div
            key={`${start}-${end}`}
            className={cn('absolute inset-y-0 rounded-sm', live ? 'bg-in-flight/55' : 'bg-ink/38')}
            style={{ left: `${start * 100}%`, width: `${(end - start) * 100}%` }}
          />
        ))}
        <div className="absolute inset-y-0 left-0 rounded-sm bg-brand" style={{ width: `${share * 100}%` }} />
        {markShares.map((mark) => (
          <div key={mark} className="absolute -inset-y-px w-[3px] bg-shade" style={{ left: `${mark * 100}%` }} />
        ))}
        <div
          className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-brand shadow-[0_2px_8px_color-mix(in_srgb,var(--shadow)_50%,transparent)]"
          style={{ left: `${share * 100}%` }}
        />
      </div>
      {hover !== null && duration ? (
        <div
          className="pointer-events-none absolute bottom-[30px] -translate-x-1/2 text-center"
          style={{ left: `clamp(110px, ${hover * 100}%, calc(100% - 110px))` }}
        >
          {live ? null : (
            <video
              ref={previewRef}
              src={src}
              muted
              preload="metadata"
              tabIndex={-1}
              aria-hidden="true"
              className="block aspect-video w-[208px] rounded-lg border-2 border-ink/85 bg-shade object-cover shadow-[0_10px_30px_color-mix(in_srgb,var(--shadow)_60%,transparent)]"
            />
          )}
          <span className="mt-1.5 inline-block rounded-md bg-shade/60 px-2 py-0.5 font-bold text-[13px] tabular-nums">
            {formatClock(hover * duration)}
          </span>
        </div>
      ) : null}
    </div>
  )
}

function TracksPanel({
  audio,
  text,
  selectedText,
  onAudio,
  onText,
}: {
  audio: AudioChoice[]
  text: TrackChoice[]
  selectedText: string
  onAudio: (index: number) => void
  onText: (key: string) => void
}) {
  const { t } = useTranslation()
  return (
    <div className="absolute right-4 bottom-24 grid w-[min(520px,calc(100vw-2rem))] grid-cols-2 overflow-hidden rounded-[14px] border border-line bg-ground-raise/92 shadow-[0_20px_60px_color-mix(in_srgb,var(--shadow)_60%,transparent)] backdrop-blur-[20px] sm:right-7">
      <section className="p-4" aria-label={t('playerAudio')}>
        <h4 className="mb-2 font-bold text-[13px] text-ink-3">{t('playerAudio')}</h4>
        {audio.length > 0 ? (
          audio.map((track) => (
            <TrackOption
              key={track.index}
              checked={track.enabled}
              label={track.label}
              note={track.note}
              onSelect={() => onAudio(track.index)}
            />
          ))
        ) : (
          <TrackOption checked label={t('playerAudioDefault')} note={null} onSelect={() => undefined} />
        )}
      </section>
      <section className="border-line border-l p-4" aria-label={t('playerSubtitles')}>
        <h4 className="mb-2 font-bold text-[13px] text-ink-3">{t('playerSubtitles')}</h4>
        {text.map((track) => (
          <TrackOption
            key={track.key}
            checked={track.key === selectedText}
            label={track.label}
            note={track.note}
            onSelect={() => onText(track.key)}
          />
        ))}
      </section>
    </div>
  )
}

function TrackOption({
  checked,
  label,
  note,
  onSelect,
}: {
  checked: boolean
  label: string
  note: string | null
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={checked}
      onClick={onSelect}
      className={cn(
        'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-[9px] text-left text-[14px] text-ink-2 hover:bg-glass',
        checked && 'font-semibold text-ink',
      )}
    >
      <Check className={cn('size-4 shrink-0', !checked && 'opacity-0')} aria-hidden="true" />
      <span className="min-w-0 truncate">{label}</span>
      {note ? <small className="ml-auto shrink-0 text-[12px] text-ink-3">{note}</small> : null}
    </button>
  )
}

function EpisodesPanel({ episodes }: { episodes: readonly EpisodeEntry[] }) {
  const { t } = useTranslation()
  return (
    <nav
      aria-label={t('playerEpisodes')}
      className="absolute right-4 bottom-24 max-h-[60vh] w-[min(380px,calc(100vw-2rem))] overflow-y-auto rounded-[14px] border border-line bg-ground-raise/92 p-2 shadow-[0_20px_60px_color-mix(in_srgb,var(--shadow)_60%,transparent)] backdrop-blur-[20px] sm:right-7"
    >
      {episodes.map((episode) =>
        episode.href && !episode.current ? (
          <Link
            key={episode.episodeNumber}
            to={episode.href}
            replace
            className="block truncate rounded-lg px-3 py-2.5 text-[14px] text-ink-2 hover:bg-glass hover:text-ink"
          >
            {episode.label}
          </Link>
        ) : (
          <span
            key={episode.episodeNumber}
            aria-current={episode.current ? 'true' : undefined}
            className={cn(
              'block truncate rounded-lg px-3 py-2.5 text-[14px]',
              episode.current ? 'bg-glass font-semibold text-ink' : 'text-ink-3',
            )}
          >
            {episode.label}
          </span>
        ),
      )}
    </nav>
  )
}

const LANGUAGE_ALIASES: Record<string, string> = {
  chi: 'zh',
  zho: 'zh',
  chs: 'zh',
  cht: 'zh',
  eng: 'en',
  jpn: 'ja',
  kor: 'ko',
  fre: 'fr',
  fra: 'fr',
  ger: 'de',
  deu: 'de',
  spa: 'es',
}

/** Whether a track's language code (ISO 639-1 or -2) is the reader's. */
export function matchesLanguage(code: string, readerLanguage: string): boolean {
  const normalized = code.toLowerCase().split(/[-_]/)[0] ?? ''
  const base = LANGUAGE_ALIASES[normalized] ?? normalized
  return base !== '' && base === readerLanguage.toLowerCase().split(/[-_]/)[0]
}

function languageName(code: string, readerLanguage: string): string {
  if (!code || code === 'und') return ''
  const normalized = code.toLowerCase().split(/[-_]/)[0] ?? ''
  const base = LANGUAGE_ALIASES[normalized] ?? normalized
  try {
    return new Intl.DisplayNames([readerLanguage], { type: 'language' }).of(base) ?? code
  } catch {
    return code
  }
}
