/**
 * Jellyfin Desktop (github.com/jellyfin/jellyfin-desktop) is a web view around a server's pages
 * with mpv as its player. It injects `window.NativeShell` into every page it opens, and resolves
 * `window.apiPromise` to a Qt WebChannel whose `player` object drives mpv (native/nativeshell.js,
 * native/mpvVideoPlayer.js). Airkino opened there plays through mpv, which plays what a browser
 * cannot.
 */

/** A Qt signal as the WebChannel exposes it. */
export interface DesktopSignal<Args extends unknown[]> {
  connect(listener: (...args: Args) => void): void
  disconnect(listener: (...args: Args) => void): void
}

/** The part of Jellyfin Desktop's `api.player` Airkino uses. Times are in milliseconds. */
export interface DesktopPlayer {
  /**
   * Plays `url`. `audioStream` and `subtitleStream` pick the file's tracks by mpv's 1-based id;
   * left out, mpv plays no audio and shows no subtitle.
   */
  load(
    url: string,
    options: { startMilliseconds: number; autoplay: boolean },
    streamdata: DesktopStreamData,
    audioStream: number,
    subtitleStream: number,
  ): void
  play(): void
  pause(): void
  stop(): void
  seekTo(milliseconds: number): void
  /** 0 to 100. */
  setVolume(volume: number): void
  setMuted(muted: boolean): void
  setPlaybackRate(rate: number): void
  /** `-1` turns off the subtitles mpv shows from the file. */
  setSubtitleStream(stream: number): void
  /** Where the video is drawn, under the page: `0, 0, 0, 0` fills the window and `-1, 0, 0, 0` hides it. */
  setVideoRectangle(x: number, y: number, width: number, height: number): void
  playing: DesktopSignal<[]>
  paused: DesktopSignal<[]>
  finished: DesktopSignal<[]>
  error: DesktopSignal<[string]>
  buffering: DesktopSignal<[number]>
  positionUpdate: DesktopSignal<[number]>
  updateDuration: DesktopSignal<[number]>
}

export interface DesktopStreamData {
  type: 'video'
  headers: Record<string, string>
  metadata: Record<string, unknown>
  media: Record<string, unknown>
}

interface DesktopWindow {
  NativeShell?: unknown
  apiPromise?: Promise<{ player: DesktopPlayer }>
}

/** Whether this page runs inside Jellyfin Desktop, where videos play through mpv. */
export function inJellyfinDesktop(): boolean {
  if (typeof window === 'undefined') return false
  const desktop = window as DesktopWindow
  return typeof desktop.NativeShell === 'object' && desktop.apiPromise instanceof Promise
}

/**
 * The translation context for copy that names where a video plays: in Jellyfin Desktop the web
 * player plays through mpv, not the browser, so copy that says "browser" has a `_desktop` form.
 */
export function desktopContext(): 'desktop' | undefined {
  return inJellyfinDesktop() ? 'desktop' : undefined
}

/** Jellyfin Desktop's player, once its WebChannel connects. */
export async function desktopPlayer(): Promise<DesktopPlayer> {
  const desktop = window as DesktopWindow
  if (!desktop.apiPromise) throw new Error('Not running in Jellyfin Desktop.')
  return (await desktop.apiPromise).player
}
