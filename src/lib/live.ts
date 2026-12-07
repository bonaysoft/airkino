import type { LiveDownloadProgress, LiveEvent } from '@shared/types/platform'
import type { Query, QueryClient, QueryKey } from '@tanstack/react-query'
import { queryKeys } from '@/lib/query-keys'

/**
 * The browser's one live connection (`GET /api/live`). While it is open, the server pushes what
 * changed and the pages stop polling; while it is not, they poll as before.
 */

let connected = false
const listeners = new Set<() => void>()

export function isLiveConnected() {
  return connected
}

export function subscribeLive(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function setConnected(next: boolean) {
  if (connected === next) return
  connected = next
  for (const listener of listeners) listener()
}

/** A `refetchInterval` that polls every `interval` ms only while the live connection is down. */
export function pollUnlessLive(interval: number | false) {
  return () => (connected ? false : interval)
}

const PROGRESS_FIELDS = [
  'stage',
  'downloadedBytes',
  'storageUploadedBytes',
  'totalBytes',
  'downloadBps',
  'storageUploadBps',
] as const satisfies ReadonlyArray<keyof LiveDownloadProgress>

type Progress = { id: string } & LiveDownloadProgress
type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null

function applyProgress(target: Json, event: Progress): Json {
  const next: Json = { ...target }
  for (const field of PROGRESS_FIELDS) if (field in target) next[field] = event[field]
  if (isObject(target.progress)) {
    const nested: Json = { ...target.progress }
    for (const field of PROGRESS_FIELDS) if (field in target.progress) nested[field] = event[field]
    next.progress = nested
  } else if ('progress' in target && 'downloadedBytes' in target) {
    // A share from 0 to 1, as availability reports it.
    next.progress =
      event.totalBytes && event.totalBytes > 0 ? Math.min(1, event.downloadedBytes / event.totalBytes) : null
  }
  return next
}

const carriesProgress = (value: Json) =>
  'downloadedBytes' in value || (isObject(value.progress) && 'downloadedBytes' in value.progress)

/**
 * Puts a download's new progress into cached data of any shape: every object with the
 * download's id that shows its bytes is updated; everything else keeps its identity.
 */
export function patchDownloadProgress<T>(data: T, event: Progress): T {
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) {
      let changed = false
      const next = value.map((item) => {
        const patched = walk(item)
        if (patched !== item) changed = true
        return patched
      })
      return changed ? next : value
    }
    if (!isObject(value)) return value
    if (value.id === event.id && carriesProgress(value)) return applyProgress(value, event)
    let next: Json | null = null
    for (const [key, item] of Object.entries(value)) {
      const patched = walk(item)
      if (patched !== item) {
        next ??= { ...value }
        next[key] = patched
      }
    }
    return next ?? value
  }
  return walk(data) as T
}

/** Where downloads appear: their lists, the admin's node tasks, availability and requests. */
const DOWNLOAD_ROOTS: QueryKey[] = [
  queryKeys.downloadTasksRoot,
  queryKeys.nodeTasks.root,
  queryKeys.availability.root,
  queryKeys.requests.root,
]
/** What a finished request brings: the library's book and album pages. */
const LIBRARY_ROOTS: QueryKey[] = [queryKeys.books.drive.books.slice(0, 2), queryKeys.music.drive.albums.slice(0, 2)]

const ROOTS_BY_EVENT: Record<Exclude<LiveEvent['type'], 'download.progress'>, QueryKey[]> = {
  'download.changed': [...DOWNLOAD_ROOTS, queryKeys.downloaders, ...LIBRARY_ROOTS],
  'request.changed': [queryKeys.requests.root, queryKeys.availability.root, ...LIBRARY_ROOTS],
  'storage-scan.changed': [queryKeys.storageScans, queryKeys.storageUsage, queryKeys.scanFiles.root],
  'downloader.changed': [queryKeys.downloaders],
  'inbox.changed': [queryKeys.inbox],
}

/** Every query that polled before the live connection, read again when it opens or closes. */
const LIVE_ROOTS: QueryKey[] = [...DOWNLOAD_ROOTS, queryKeys.downloaders, queryKeys.storageScans, ...LIBRARY_ROOTS]

const startsWith = (key: QueryKey, root: QueryKey) => root.every((part, index) => key[index] === part)
/** A play address is fetched once an hour on its own; nothing pushed changes it. */
const isPlayAddress = (key: QueryKey) => key[0] === 'availability' && key[1] === 'play-address'

const CHANGE_DELAY_MS = 300
/** How often pushed progress may refresh what it does not carry: a downloader's speed, a task's pieces. */
const SUMMARY_REFRESH_MS = 10_000
const SUMMARY_ROOTS: QueryKey[] = [queryKeys.downloaders, [...queryKeys.nodeTasks.root, 'detail']]

/** Applies pushed events to the query cache. */
export function createLiveEventHandler(queryClient: QueryClient) {
  const pending = new Set<QueryKey>()
  let timer: ReturnType<typeof setTimeout> | null = null
  let summaryRefreshedAt = 0

  const refresh = (roots: readonly QueryKey[]) => {
    const matches = (query: Query) =>
      !isPlayAddress(query.queryKey) && roots.some((root) => startsWith(query.queryKey, root))
    return queryClient.invalidateQueries({ predicate: matches })
  }
  const flush = () => {
    timer = null
    const roots = [...pending]
    pending.clear()
    void refresh(roots)
  }

  return {
    handle(event: LiveEvent) {
      if (event.type === 'download.progress') {
        for (const root of DOWNLOAD_ROOTS) {
          queryClient.setQueriesData({ queryKey: root }, (data: unknown) =>
            data === undefined ? data : patchDownloadProgress(data, event),
          )
        }
        const now = Date.now()
        if (now - summaryRefreshedAt >= SUMMARY_REFRESH_MS) {
          summaryRefreshedAt = now
          void refresh(SUMMARY_ROOTS)
        }
        return
      }
      for (const root of ROOTS_BY_EVENT[event.type] ?? []) pending.add(root)
      timer ??= setTimeout(flush, CHANGE_DELAY_MS)
    },
    /** The connection opened or closed: catch up, and let polling stop or resume. */
    resync() {
      return refresh(LIVE_ROOTS)
    },
    dispose() {
      if (timer) clearTimeout(timer)
      timer = null
      pending.clear()
    },
  }
}

const PING_MS = 30_000
const RETRY_MIN_MS = 1_000
const RETRY_MAX_MS = 60_000

/**
 * Keeps the live connection open while signed in, reconnecting with backoff, and returns how to
 * close it.
 */
export function connectLive(queryClient: QueryClient, url = liveUrl()): () => void {
  const handler = createLiveEventHandler(queryClient)
  let socket: WebSocket | null = null
  let ping: ReturnType<typeof setInterval> | null = null
  let retry: ReturnType<typeof setTimeout> | null = null
  let delay = RETRY_MIN_MS
  let stopped = false

  const down = () => {
    if (ping) clearInterval(ping)
    ping = null
    socket = null
    if (connected) {
      setConnected(false)
      void handler.resync()
    }
    if (stopped) return
    retry = setTimeout(open, delay)
    delay = Math.min(delay * 2, RETRY_MAX_MS)
  }

  function open() {
    retry = null
    const ws = new WebSocket(url)
    socket = ws
    ws.addEventListener('open', () => {
      delay = RETRY_MIN_MS
      setConnected(true)
      void handler.resync()
      ping = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send('ping'), PING_MS)
    })
    ws.addEventListener('message', (message) => {
      if (typeof message.data !== 'string' || message.data === 'pong') return
      try {
        handler.handle(JSON.parse(message.data) as LiveEvent)
      } catch {
        // A frame this version does not understand.
      }
    })
    ws.addEventListener('close', () => {
      if (socket === ws) down()
    })
  }

  open()
  return () => {
    stopped = true
    if (retry) clearTimeout(retry)
    handler.dispose()
    const ws = socket
    socket = null
    if (ping) clearInterval(ping)
    ws?.close(1000, 'Signed out')
    setConnected(false)
  }
}

function liveUrl() {
  const url = new URL('/api/live', window.location.href)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  return url.toString()
}
