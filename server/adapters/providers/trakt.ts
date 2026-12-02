// Trakt's API (https://trakt.docs.apiary.io) with the instance's Trakt app. Members sign in with
// the OAuth device flow, so the instance needs no redirect URL.

import type {
  TraktDeviceCode,
  TraktDevicePoll,
  TraktGateway,
  TraktItem,
  TraktLibrary,
  TraktTokens,
} from '@server/usecases/ports'

const TRAKT_API = 'https://api.trakt.tv'

export interface TraktAppConfig {
  clientId: string
  clientSecret: string
}

interface TraktIds {
  tmdb?: number | null
}

interface TraktEntry {
  type?: string
  listed_at?: string
  last_watched_at?: string
  movie?: { ids?: TraktIds }
  show?: { ids?: TraktIds; aired_episodes?: number }
  seasons?: Array<{ number?: number; episodes?: unknown[] }>
}

interface TraktTokenResponse {
  access_token?: string
  refresh_token?: string
  expires_in?: number
  created_at?: number
}

export function createTraktGateway(config: TraktAppConfig, fetcher: typeof fetch = fetch): TraktGateway {
  function headers(accessToken?: string): HeadersInit {
    return {
      'Content-Type': 'application/json',
      'trakt-api-version': '2',
      'trakt-api-key': config.clientId,
      'User-Agent': 'Airkino',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    }
  }

  async function get<T>(path: string, accessToken: string): Promise<T> {
    const response = await fetcher(`${TRAKT_API}${path}`, { headers: headers(accessToken) })
    if (response.status === 401) throw new Error('Trakt session expired.')
    if (!response.ok) throw new Error(`Trakt request failed: ${response.status}`)
    return (await response.json()) as T
  }

  async function post(path: string, body: unknown): Promise<Response> {
    return fetcher(`${TRAKT_API}${path}`, { method: 'POST', headers: headers(), body: JSON.stringify(body) })
  }

  return {
    async startDeviceLogin(): Promise<TraktDeviceCode> {
      const response = await post('/oauth/device/code', { client_id: config.clientId })
      if (!response.ok) throw new Error(`Trakt device code failed: ${response.status}`)
      const payload = (await response.json()) as {
        device_code?: string
        user_code?: string
        verification_url?: string
        expires_in?: number
        interval?: number
      }
      if (!payload.device_code || !payload.user_code) throw new Error('Trakt returned no device code.')
      return {
        deviceCode: payload.device_code,
        userCode: payload.user_code,
        verificationUrl: payload.verification_url || 'https://trakt.tv/activate',
        expiresIn: payload.expires_in ?? 600,
        interval: payload.interval ?? 5,
      }
    },

    async pollDeviceLogin(deviceCode: string): Promise<TraktDevicePoll> {
      const response = await post('/oauth/device/token', {
        code: deviceCode,
        client_id: config.clientId,
        client_secret: config.clientSecret,
      })
      if (response.ok) return { status: 'authorized', tokens: toTokens((await response.json()) as TraktTokenResponse) }
      // 400 pending, 429 slow down, 418 denied, 404/409/410 not usable any more.
      if (response.status === 400) return { status: 'pending' }
      if (response.status === 429) return { status: 'slow_down' }
      if (response.status === 418) return { status: 'denied' }
      if ([404, 409, 410].includes(response.status)) return { status: 'expired' }
      throw new Error(`Trakt device token failed: ${response.status}`)
    },

    async refresh(refreshToken: string): Promise<TraktTokens> {
      const response = await post('/oauth/token', {
        refresh_token: refreshToken,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: 'urn:ietf:wg:oauth:2.0:oob',
        grant_type: 'refresh_token',
      })
      if (!response.ok) throw new Error('Trakt session expired.')
      return toTokens((await response.json()) as TraktTokenResponse)
    },

    async account(accessToken: string) {
      const payload = await get<{
        user?: { username?: string; name?: string | null; images?: { avatar?: { full?: string } } }
      }>('/users/settings', accessToken)
      const username = payload.user?.username ?? ''
      return {
        username,
        name: payload.user?.name || username,
        avatarUrl: payload.user?.images?.avatar?.full ?? null,
      }
    },

    async library(accessToken: string): Promise<TraktLibrary> {
      const [watchlistMovies, watchlistShows, watchedMovies, watchedShows, lists] = await Promise.all([
        get<TraktEntry[]>('/sync/watchlist/movies', accessToken),
        get<TraktEntry[]>('/sync/watchlist/shows', accessToken),
        get<TraktEntry[]>('/sync/watched/movies', accessToken),
        get<TraktEntry[]>('/sync/watched/shows?extended=full', accessToken),
        get<Array<{ name?: string; ids?: { trakt?: number } }>>('/users/me/lists', accessToken),
      ])
      const shows = watchedShows.map((entry) => ({ entry, complete: showComplete(entry) }))
      const listItems = await Promise.all(
        lists.flatMap((list) =>
          list.ids?.trakt
            ? [
                get<TraktEntry[]>(`/users/me/lists/${list.ids.trakt}/items/movie,show`, accessToken).then((items) => ({
                  name: list.name ?? '',
                  items: items.flatMap((item) => toItem(item, item.listed_at)),
                })),
              ]
            : [],
        ),
      )
      return {
        watchlist: [...watchlistMovies, ...watchlistShows].flatMap((item) => toItem(item, item.listed_at)),
        watched: [
          ...watchedMovies.flatMap((item) => toItem(item, item.last_watched_at, 'movie')),
          ...shows.filter((show) => show.complete).flatMap(({ entry }) => toItem(entry, entry.last_watched_at, 'tv')),
        ],
        inProgress: shows
          .filter((show) => !show.complete)
          .flatMap(({ entry }) => toItem(entry, entry.last_watched_at, 'tv')),
        lists: listItems,
      }
    },
  }
}

/** A series counts as watched once every aired episode is. */
function showComplete(entry: TraktEntry): boolean {
  const aired = entry.show?.aired_episodes ?? 0
  const watched = (entry.seasons ?? [])
    .filter((season) => (season.number ?? 0) > 0)
    .reduce((sum, season) => sum + (season.episodes?.length ?? 0), 0)
  return aired > 0 && watched >= aired
}

function toItem(entry: TraktEntry, at: string | undefined, kind?: 'movie' | 'tv'): TraktItem[] {
  const resolved = kind ?? (entry.movie ? 'movie' : entry.show ? 'tv' : null)
  const tmdbId = resolved === 'movie' ? entry.movie?.ids?.tmdb : resolved === 'tv' ? entry.show?.ids?.tmdb : null
  return resolved && tmdbId ? [{ kind: resolved, tmdbId, at: at ?? null }] : []
}

function toTokens(payload: TraktTokenResponse): TraktTokens {
  if (!payload.access_token || !payload.refresh_token) throw new Error('Trakt returned no tokens.')
  const createdAt = (payload.created_at ?? Math.floor(Date.now() / 1000)) * 1000
  return {
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token,
    expiresAt: new Date(createdAt + (payload.expires_in ?? 86_400) * 1000).toISOString(),
  }
}
