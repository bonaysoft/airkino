// A play queue for a playlist's Play all and Shuffle: the web player opens the first entry and,
// at the end of each, the next one. The queue lives in this tab's session, and the player's
// address names it (`?queue=<playlist id>`), so a reload keeps going and another tab is unaffected.

import type { PlaylistEntry } from '@shared/types/shelf'
import { episodeWatchPath } from '@/lib/episode-play'

const STORAGE_KEY = 'airkino.play-queue'

export interface QueueItem {
  /** The web player's path for the entry. */
  path: string
  label: string
  stillUrl: string | null
}

interface StoredQueue {
  id: string
  items: QueueItem[]
}

/** The web player's path for a playlist entry; null for one the web player cannot open. */
export function entryWatchPath(entry: PlaylistEntry): string | null {
  if (entry.tmdbId === null) return null
  if (entry.kind === 'movie') return `/watch/movie/${entry.tmdbId}`
  if (entry.kind === 'episode' && entry.seasonNumber !== null && entry.episodeNumber !== null) {
    return episodeWatchPath(entry.tmdbId, entry.seasonNumber, entry.episodeNumber)
  }
  return null
}

/** The entries in a play order: the playlist's, or shuffled. */
export function queueItems(
  entries: PlaylistEntry[],
  label: (entry: PlaylistEntry) => string,
  shuffle = false,
  random: () => number = Math.random,
): QueueItem[] {
  const items = entries.flatMap((entry) => {
    const path = entryWatchPath(entry)
    return path ? [{ path, label: label(entry), stillUrl: entry.backdropUrl }] : []
  })
  if (!shuffle) return items
  for (let index = items.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1))
    ;[items[index], items[swap]] = [items[swap] as QueueItem, items[index] as QueueItem]
  }
  return items
}

/** Starts a queue and returns where the player opens: the first item, naming the queue. */
export function startQueue(id: string, items: QueueItem[]): string | null {
  const [first] = items
  if (!first) return null
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ id, items } satisfies StoredQueue))
  } catch {
    // Without session storage the first entry still plays; the queue just stops after it.
  }
  return queuedPath(first.path, id)
}

/** What plays after the item at `path` in the queue the address names; null at its end. */
export function nextInQueue(queueId: string | null, path: string): QueueItem | null {
  if (!queueId) return null
  let queue: StoredQueue | null = null
  try {
    queue = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null') as StoredQueue | null
  } catch {
    return null
  }
  if (!queue || queue.id !== queueId) return null
  const index = queue.items.findIndex((item) => item.path === path)
  const next = index >= 0 ? queue.items[index + 1] : undefined
  return next ? { ...next, path: queuedPath(next.path, queueId) } : null
}

function queuedPath(path: string, queueId: string): string {
  return `${path}?queue=${encodeURIComponent(queueId)}`
}
