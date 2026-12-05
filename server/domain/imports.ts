// Imports (settings.html › Imports): which public list a link names, and what one sync does
// with each title a source lists. Pure rules; the use cases fetch and write.

import type { ImportListProvider, ImportPolicy } from '@shared/types'

/** A list link reduced to the list it names. */
export interface ImportListRef {
  provider: ImportListProvider
  /** The list's id on its site: `user/slug` (Letterboxd, MDBList) or a number (TMDB). */
  externalId: string
  /** The canonical address of the list's page. */
  url: string
}

/**
 * The public list a link points at, or null when it is not a list on Letterboxd, TMDB or MDBList.
 * A Letterboxd watchlist counts as a list.
 */
export function parseImportListUrl(input: string): ImportListRef | null {
  const raw = input.trim()
  let url: URL
  try {
    // People paste links without the scheme too.
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  const host = url.hostname.toLowerCase().replace(/^(www|m)\./, '')
  const parts = url.pathname.split('/').filter(Boolean)
  if (host === 'letterboxd.com') {
    const [user, kind, slug] = parts
    if (user && kind === 'watchlist') {
      return {
        provider: 'letterboxd',
        externalId: `${user}/watchlist`,
        url: `https://letterboxd.com/${user}/watchlist/`,
      }
    }
    if (user && kind === 'list' && slug) {
      return {
        provider: 'letterboxd',
        externalId: `${user}/${slug}`,
        url: `https://letterboxd.com/${user}/list/${slug}/`,
      }
    }
    return null
  }
  if (host === 'themoviedb.org') {
    const id = parts[0] === 'list' ? parts[1]?.match(/^(\d+)/)?.[1] : undefined
    return id ? { provider: 'tmdb', externalId: id, url: `https://www.themoviedb.org/list/${id}` } : null
  }
  if (host === 'mdblist.com') {
    const [lists, user, slug] = parts
    return lists === 'lists' && user && slug
      ? { provider: 'mdblist', externalId: `${user}/${slug}`, url: `https://mdblist.com/lists/${user}/${slug}` }
      : null
  }
  return null
}

/**
 * Whether a link is on IMDb. Airkino does not read IMDb (its API forbids public and commercial
 * use), so such a link is answered with the way through MDBList instead of a plain refusal.
 */
export function isImdbLink(input: string): boolean {
  return /^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[a-z0-9-]+\.)*imdb\.com(?:[/:?#]|$)/i.test(input.trim())
}

/** How a source lists a title: wanted (watchlist, want-to-watch, a list) or watched. */
export type ImportedStatus = 'saved' | 'watched'

/**
 * Whether a title still has to be requested, or why it never will be: `none` when the source's
 * policy only saves or the title is watched, `requested`, or `skipped` (held, or
 * already asked for). A title whose request was refused by the weekly quota stays `null`, so a
 * later sync tries again.
 */
export type ImportRequestState = 'none' | 'requested' | 'skipped'

/** What a source already brought in for one title. */
export interface ImportedItemState {
  status: ImportedStatus
  requestState: ImportRequestState | null
}

export interface ImportItemPlan {
  /** Mark the title saved in the member's library. */
  save: boolean
  /** Mark the title watched in the member's library. */
  watch: boolean
  /** Ask for the title (subject to the library and the quota). */
  request: boolean
  /** The request state to record when nothing is requested. */
  requestState: ImportRequestState | null
}

/**
 * What a sync does with one listed title, given what earlier syncs did. A title is saved or
 * marked watched the first time it appears and when it moves to watched; only titles new to
 * the source, or ones a quota held back, are requested, and only under the `request` policy.
 * Switching a source to `request` therefore asks for titles added from then on.
 */
export function planImportItem(
  previous: ImportedItemState | null,
  status: ImportedStatus,
  policy: ImportPolicy,
): ImportItemPlan {
  const changed = !previous || previous.status !== status
  const save = changed && status === 'saved'
  const watch = changed && status === 'watched'
  if (status === 'watched') return { save, watch, request: false, requestState: previous?.requestState ?? 'none' }
  if (previous?.requestState) return { save, watch, request: false, requestState: previous.requestState }
  if (policy === 'save') return { save, watch, request: false, requestState: 'none' }
  return { save, watch, request: true, requestState: null }
}

/** How many wanted titles a first import requests on its own; past it, only recent ones are. */
export const IMPORT_FIRST_REQUESTS = 10
/** How recently a title must have been marked wanted for a sync to request it on its own. */
export const IMPORT_RECENT_MS = 30 * 24 * 60 * 60 * 1000

/** A wanted title a sync may request: when it was marked, and whether an earlier sync chose it already. */
export interface ImportRequestCandidate {
  mediaKey: string
  /** When the source says it was marked wanted; null when it does not say. */
  at: string | null
  /** Chosen by an earlier sync and held back by the quota, so it is asked for again. */
  retry: boolean
}

/**
 * Which wanted titles a sync requests, so an import of a long backlog does not spend the quota on
 * titles marked years ago. A first import requests every wanted title when there are at most ten,
 * and otherwise the ten marked most recently within the last thirty days. A later sync requests
 * the titles marked within the last thirty days, and those its source gives no date for (a list
 * adds them as it goes); an older title is one a source matched late, not one newly wanted. A
 * title an earlier sync chose is always asked for again.
 */
export function chooseImportRequests(
  candidates: readonly ImportRequestCandidate[],
  firstSync: boolean,
  now: number,
): Set<string> {
  const chosen = new Set(candidates.filter((item) => item.retry).map((item) => item.mediaKey))
  const fresh = candidates.filter((item) => !item.retry)
  if (firstSync && fresh.length <= IMPORT_FIRST_REQUESTS) {
    for (const item of fresh) chosen.add(item.mediaKey)
    return chosen
  }
  const since = now - IMPORT_RECENT_MS
  const recent = fresh
    .flatMap((item) => {
      const at = item.at ? Date.parse(item.at) : Number.NaN
      return Number.isFinite(at) && at >= since ? [{ mediaKey: item.mediaKey, at }] : []
    })
    .sort((a, b) => b.at - a.at)
  for (const item of firstSync ? recent.slice(0, IMPORT_FIRST_REQUESTS) : recent) chosen.add(item.mediaKey)
  if (!firstSync) for (const item of fresh) if (item.at === null) chosen.add(item.mediaKey)
  return chosen
}
