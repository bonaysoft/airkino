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
 * policy only saves or the title is watched, `requested`, or `skipped` (never-get, held, or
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
  /** Ask for the title (subject to never-get, the library and the quota). */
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
