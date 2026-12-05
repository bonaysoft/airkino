import { throwIfMetadataBusy } from '@server/adapters/gateways/metadata-cloud'
import { pickAlbum, type RecordingCandidate } from '@server/domain/music-match'
import {
  type MetadataReadOptions,
  type MusicArtistLookup,
  type MusicProvider,
  MusicProviderError,
  type MusicSourceTargets,
  type SourceTarget,
} from '@server/usecases/ports'
import { buildMusicBrainzMediaKey, parseMusicBrainzArtistKey, parseMusicBrainzMediaKey } from '@shared/media-key'
import { musicNameKey } from '@shared/music-names'
import type {
  MusicAlbumDetails,
  MusicAlbumOverview,
  MusicAlbumSearchItem,
  MusicAlias,
  MusicArtistCredit,
  MusicArtistSearchItem,
  MusicCoverArt,
  MusicDiscoveryInput,
  MusicMedium,
  MusicRecordingDetails,
  MusicReleaseSummary,
  MusicSearchItem,
  MusicSongSearchItem,
  MusicTrack,
  MusicTrackSearchItem,
  ResourcePage,
} from '@shared/types'

interface MusicBrainzSearchResponse {
  'release-groups'?: MusicBrainzReleaseGroup[]
}

interface MusicBrainzReleaseGroup {
  id?: string
  title?: string
  disambiguation?: string
  'first-release-date'?: string
  'primary-type'?: string
  'secondary-types'?: string[]
  'artist-credit'?: MusicBrainzArtistCredit[]
  releases?: MusicBrainzRelease[]
  aliases?: MusicBrainzAlias[]
  genres?: MusicBrainzGenre[]
  relations?: MusicBrainzArtist['relations']
}

interface MusicBrainzGenre {
  name?: string
  count?: number
}

interface MusicBrainzArtist {
  id?: string
  name?: string
  type?: string | null
  country?: string | null
  disambiguation?: string
  'life-span'?: { begin?: string | null; end?: string | null }
  genres?: MusicBrainzGenre[]
  relations?: Array<{ type?: string; url?: { resource?: string } }>
}

interface MusicBrainzReleaseGroupBrowse {
  'release-groups'?: MusicBrainzReleaseGroup[]
}

interface MusicBrainzRelease {
  id?: string
  title?: string
  date?: string
  country?: string
  status?: string
  barcode?: string
  disambiguation?: string
  'artist-credit'?: MusicBrainzArtistCredit[]
  'release-group'?: MusicBrainzReleaseGroup
  media?: MusicBrainzMedium[]
  aliases?: MusicBrainzAlias[]
  /** Which images the Cover Art Archive has for the release; only a release lookup carries it. */
  'cover-art-archive'?: { front?: boolean; back?: boolean }
}

interface MusicBrainzRecordingSearchItem {
  id?: string
  title?: string
  length?: number | null
  disambiguation?: string
  'artist-credit'?: MusicBrainzArtistCredit[]
  releases?: MusicBrainzRelease[]
}

interface MusicBrainzArtistCredit {
  name?: string
  joinphrase?: string
  artist?: {
    id?: string
    name?: string
    aliases?: MusicBrainzAlias[]
  }
}

interface MusicBrainzAlias {
  name?: string
  locale?: string | null
  primary?: boolean | string
  type?: string | null
}

interface MusicBrainzMedium {
  position?: number
  format?: string
  title?: string
  'track-count'?: number
  tracks?: MusicBrainzTrack[]
}

interface MusicBrainzTrack {
  position?: number
  number?: string
  title?: string
  length?: number
  recording?: {
    id?: string
    title?: string
    isrcs?: string[]
  }
}

interface ListenBrainzTopReleasesResponse {
  payload?: {
    releases?: ListenBrainzTopRelease[]
  }
}

interface ListenBrainzTopRecordingsResponse {
  payload?: {
    recordings?: ListenBrainzTopRecording[]
  }
}

interface ListenBrainzTopRelease {
  release_mbid?: string
  release_name?: string
  artist_name?: string
  artist_mbids?: string[]
  caa_id?: number
  caa_release_mbid?: string
  listen_count?: number
}

interface ListenBrainzTopRecording {
  recording_mbid?: string
  recording_name?: string
  track_name?: string
  release_name?: string
  artist_name?: string
  artist_mbids?: string[]
  caa_id?: number
  caa_release_mbid?: string
  listen_count?: number
}

// Image URLs the browser loads; the cover lookups themselves go to the configured target.
const COVER_ART_ARCHIVE_IMAGE_BASE = 'https://coverartarchive.org'
const MUSICBRAINZ_USER_AGENT = 'airkino/0.0.1 (https://github.com/bonaysoft/airkino)'
const MUSICBRAINZ_REQUEST_INTERVAL_MS = 1000
const MUSICBRAINZ_HOST = 'musicbrainz.org'
// A read through AirMeta that finds it busy is tried again at most this often, waiting as it asks
// when that is short enough for a page to wait.
const MIRROR_BUSY_RETRIES = 2
const MIRROR_MIN_RETRY_MS = 250
const MIRROR_MAX_RETRY_MS = 3000
/** How many recordings a song's lookup reads; the right one is nearly always among the first. */
const RECORDING_SEARCH_LIMIT = 25
/** How many artists or songs a member's search lists. */
const CATALOG_SEARCH_LIMIT = 20
const MBID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

let nextMusicBrainzRequestAt = 0
let musicBrainzQueue = Promise.resolve()

export async function searchMusicAlbums(
  targets: MusicSourceTargets,
  input: {
    q?: string
    query?: string
    artist?: string
    title?: string
    tag?: string
    releaseType?: string
    year?: string
    limit?: number
    page?: number
  },
  metadataOrigin?: string,
): Promise<ResourcePage<MusicAlbumSearchItem>> {
  const page = input.page ?? 1
  const pageSize = input.limit ?? 20
  const url = new URL(`${targets.musicbrainz.baseUrl}/release-group`)
  url.searchParams.set('fmt', 'json')
  url.searchParams.set('inc', 'artist-credits+releases')
  url.searchParams.set('limit', String(pageSize))
  url.searchParams.set('offset', String((page - 1) * pageSize))
  url.searchParams.set('query', buildReleaseGroupSearchQuery(input))

  const payload = (await fetchMusicBrainzJson(
    url,
    metadataOrigin,
    targets.musicbrainz.signal,
  )) as MusicBrainzSearchResponse
  // Covers load in the browser straight from the Cover Art Archive; asking it which exist first
  // takes seconds an album, as it answers from archive.org.
  const results = (payload['release-groups'] ?? [])
    .map((group) => toMusicAlbumSearchItem(group, releaseGroupCoverArt(group.id ?? '')))
    .filter((item): item is MusicAlbumSearchItem => item !== null)
  return toResourcePage(results, page, pageSize)
}

export async function discoverMusicAlbums(
  targets: MusicSourceTargets,
  input: MusicDiscoveryInput,
  metadataOrigin?: string,
): Promise<ResourcePage<MusicSearchItem>> {
  if (input.mode === 'genre') {
    return searchMusicAlbums(
      targets,
      {
        tag: input.genre,
        releaseType: input.releaseType,
        year: input.year,
        page: input.page,
        limit: input.pageSize,
      },
      metadataOrigin,
    )
  }

  if (!targets.listenBrainzBaseUrl) {
    throw new MusicProviderError('ListenBrainz cannot be read now.', 503, 'LISTENBRAINZ_UNAVAILABLE')
  }
  const url = new URL(
    `${targets.listenBrainzBaseUrl}/stats/sitewide/${input.chartType === 'tracks' ? 'recordings' : 'releases'}`,
  )
  url.searchParams.set('count', String(input.pageSize))
  url.searchParams.set('offset', String((input.page - 1) * input.pageSize))
  url.searchParams.set('range', input.range)

  if (input.chartType === 'tracks') {
    const payload = (await fetchListenBrainzJson(url, metadataOrigin)) as ListenBrainzTopRecordingsResponse
    if (payload.payload?.recordings !== undefined && !Array.isArray(payload.payload.recordings)) {
      throw new MusicProviderError(
        'ListenBrainz top recordings response has invalid recordings.',
        502,
        'LISTENBRAINZ_FAILED',
      )
    }
    const results = (payload.payload?.recordings ?? [])
      .map(toPopularMusicRecordingSearchItem)
      .filter((item): item is MusicTrackSearchItem => item !== null)
    return toResourcePage(results, input.page, input.pageSize)
  }

  const payload = (await fetchListenBrainzJson(url, metadataOrigin)) as ListenBrainzTopReleasesResponse
  if (payload.payload?.releases !== undefined && !Array.isArray(payload.payload.releases)) {
    throw new MusicProviderError('ListenBrainz top releases response has invalid releases.', 502, 'LISTENBRAINZ_FAILED')
  }
  const releases = payload.payload?.releases ?? []
  const results = releases
    .map(toPopularMusicAlbumSearchItem)
    .filter((item): item is MusicAlbumSearchItem => item !== null)
  // The chart counts each edition of an album apart; the page shows the album once. Whether a
  // next page exists still follows the chart's own length.
  return { ...toResourcePage(results, input.page, input.pageSize), results: oneEditionEach(results) }
}

/** The first of the albums with the same artist and title, which the chart ranks highest. */
function oneEditionEach(items: MusicAlbumSearchItem[]): MusicAlbumSearchItem[] {
  const seen = new Set<string>()
  return items.filter((item) => {
    const key = `${musicNameKey(item.artist ?? '')}\u0000${musicNameKey(item.title)}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export async function getMusicAlbumDetails(
  targets: MusicSourceTargets,
  mediaKey: string,
  metadataOrigin?: string,
): Promise<MusicAlbumDetails> {
  const parts = parseMusicBrainzAlbumMediaKey(mediaKey)
  if (!parts) {
    throw new MusicProviderError('Unsupported music media key.', 400, 'INVALID_MUSIC_MEDIA_KEY')
  }

  if (parts.resourceType === 'release') {
    const release = await lookupRelease(targets.musicbrainz, parts.id, metadataOrigin)
    return detailsFromRelease(mediaKey, release)
  }

  const releaseGroup = await lookupReleaseGroup(targets.musicbrainz, parts.id, metadataOrigin)
  const preferredRelease = selectPreferredRelease(releaseGroup.releases ?? [])
  if (!preferredRelease?.id) {
    const summary = toMusicAlbumSearchItem(releaseGroup, releaseGroupCoverArt(releaseGroup.id ?? ''))
    if (!summary) throw new MusicProviderError('MusicBrainz album response is invalid.', 502, 'MUSIC_PROVIDER_FAILED')
    return {
      ...summary,
      detailMediaKey: mediaKey,
      releaseMbid: null,
      preferredRelease: null,
      releases: [],
      barcode: null,
      aliases: toMusicAliases(releaseGroup.aliases ?? []),
      formats: [],
      media: [],
    }
  }

  const release = await lookupRelease(targets.musicbrainz, preferredRelease.id, metadataOrigin)
  return {
    ...detailsFromRelease(mediaKey, release, releaseGroup),
    genres: genreNames(releaseGroup.genres),
  }
}

/**
 * An album from its release-group read alone: what it is, and which edition is its preferred one,
 * whose tracks are read apart. One MusicBrainz read, the first of the two `getMusicAlbumDetails`
 * makes, so a page can show the album before its tracks arrive.
 */
export async function getMusicAlbum(
  targets: MusicSourceTargets,
  mediaKey: string,
  metadataOrigin?: string,
): Promise<MusicAlbumOverview> {
  const parts = parseMusicBrainzAlbumMediaKey(mediaKey)
  if (parts?.resourceType !== 'release-group') {
    throw new MusicProviderError('An album identifier is required.', 400, 'INVALID_ALBUM_ID')
  }
  const releaseGroup = await lookupReleaseGroup(targets.musicbrainz, parts.id, metadataOrigin)
  const summary = toMusicAlbumSearchItem(releaseGroup, releaseGroupCoverArt(releaseGroup.id ?? ''))
  if (!summary) throw new MusicProviderError('MusicBrainz album response is invalid.', 502, 'MUSIC_PROVIDER_FAILED')
  const preferred = selectPreferredRelease(releaseGroup.releases ?? [])
  return {
    ...summary,
    genres: genreNames(releaseGroup.genres),
    preferredEditionKey: preferred?.id ? buildMusicBrainzMediaKey('release', preferred.id) : null,
  }
}

/** The names of the genres MusicBrainz lists, most voted first. */
function genreNames(genres: MusicBrainzGenre[] | undefined): string[] {
  return [...(genres ?? [])]
    .filter((genre): genre is MusicBrainzGenre & { name: string } => Boolean(genre.name))
    .sort((a, b) => (b.count ?? 0) - (a.count ?? 0))
    .map((genre) => genre.name)
    .slice(0, 5)
}

/** A MusicBrainz artist with their albums and EPs (studio releases, no compilations or lives). */
export async function getMusicArtist(
  targets: MusicSourceTargets,
  mediaKey: string,
  metadataOrigin?: string,
  includeAlbums = true,
): Promise<MusicArtistLookup> {
  const mbid = parseMusicBrainzArtistKey(mediaKey)
  if (!mbid) throw new MusicProviderError('Unsupported music artist key.', 400, 'INVALID_MUSIC_MEDIA_KEY')
  const lookup = new URL(`${targets.musicbrainz.baseUrl}/artist/${mbid}`)
  lookup.searchParams.set('fmt', 'json')
  lookup.searchParams.set('inc', 'genres+url-rels')
  const [artist, albums] = await Promise.all([
    fetchMusicBrainzJson(lookup, metadataOrigin) as Promise<MusicBrainzArtist>,
    includeAlbums ? browseArtistAlbums(targets, mbid, metadataOrigin) : [],
  ])
  if (!artist.id || !artist.name) {
    throw new MusicProviderError(
      'MusicBrainz artist response is missing required fields.',
      502,
      'MUSIC_PROVIDER_FAILED',
    )
  }
  return {
    mediaKey,
    mbid,
    name: artist.name,
    type: artist.type ?? null,
    country: artist.country ?? null,
    disambiguation: artist.disambiguation?.trim() || null,
    beginYear: artist['life-span']?.begin?.slice(0, 4) ?? null,
    endYear: artist['life-span']?.end?.slice(0, 4) ?? null,
    genres: genreNames(artist.genres),
    albums,
    ...linkedIds(artist.relations ?? []),
  }
}

async function browseArtistAlbums(targets: MusicSourceTargets, mbid: string, metadataOrigin?: string) {
  const browse = new URL(`${targets.musicbrainz.baseUrl}/release-group`)
  browse.searchParams.set('fmt', 'json')
  browse.searchParams.set('artist', mbid)
  browse.searchParams.set('type', 'album|ep')
  browse.searchParams.set('inc', 'artist-credits')
  browse.searchParams.set('limit', '100')
  const browsed = (await fetchMusicBrainzJson(browse, metadataOrigin)) as MusicBrainzReleaseGroupBrowse
  const groups = browsed['release-groups'] ?? []
  return groups
    .filter((group) => (group['secondary-types'] ?? []).length === 0)
    .flatMap((group) => {
      // Covers load in the browser straight from the Cover Art Archive; a missing one falls back.
      const item = toMusicAlbumSearchItem(group, releaseGroupCoverArt(group.id ?? ''))
      return item ? [item] : []
    })
    .sort((a, b) => (b.firstReleaseDate ?? '').localeCompare(a.firstReleaseDate ?? ''))
}

/** The Deezer and Wikidata ids MusicBrainz links the artist to. */
function linkedIds(relations: NonNullable<MusicBrainzArtist['relations']>) {
  const resources = relations.map((relation) => relation.url?.resource ?? '')
  const deezerIds = resources.flatMap((url) => /^https?:\/\/(?:www\.)?deezer\.com\/artist\/(\d+)$/.exec(url)?.[1] ?? [])
  const wikidataId = resources
    .map((url) => /^https?:\/\/www\.wikidata\.org\/wiki\/(Q\d+)$/.exec(url)?.[1])
    .find(Boolean)
  return { deezerIds: [...new Set(deezerIds)], wikidataId: wikidataId ?? null }
}

/** The release's own covers, as far as its lookup says the Cover Art Archive has them. */
function releaseCoverArt(release: MusicBrainzRelease): MusicCoverArt {
  const flags = release['cover-art-archive']
  if (!release.id || !MBID_PATTERN.test(release.id)) return emptyCoverArt()
  const base = `${COVER_ART_ARCHIVE_IMAGE_BASE}/release/${release.id}`
  return {
    frontUrl: flags?.front ? `${base}/front` : null,
    frontThumbnailUrl: flags?.front ? `${base}/front-500` : null,
    backUrl: flags?.back ? `${base}/back` : null,
    backThumbnailUrl: flags?.back ? `${base}/back-500` : null,
  }
}

function releaseGroupCoverArt(mbid: string): MusicCoverArt {
  if (!MBID_PATTERN.test(mbid)) return emptyCoverArt()
  const base = `${COVER_ART_ARCHIVE_IMAGE_BASE}/release-group/${mbid}`
  return { frontUrl: `${base}/front`, frontThumbnailUrl: `${base}/front-500`, backUrl: null, backThumbnailUrl: null }
}

async function lookupReleaseGroup(
  target: SourceTarget,
  mbid: string,
  metadataOrigin?: string,
): Promise<MusicBrainzReleaseGroup> {
  const url = new URL(`${target.baseUrl}/release-group/${mbid}`)
  url.searchParams.set('fmt', 'json')
  url.searchParams.set('inc', 'artist-credits+releases+genres')

  const payload = (await fetchMusicBrainzJson(url, metadataOrigin)) as MusicBrainzReleaseGroup
  if (!payload.id || !payload.title) {
    throw new MusicProviderError(
      'MusicBrainz release group response is missing required fields.',
      502,
      'MUSIC_PROVIDER_FAILED',
    )
  }
  return payload
}

async function lookupRelease(target: SourceTarget, mbid: string, metadataOrigin?: string): Promise<MusicBrainzRelease> {
  const url = new URL(`${target.baseUrl}/release/${mbid}`)
  url.searchParams.set('fmt', 'json')
  url.searchParams.set('inc', 'artist-credits+release-groups+media+recordings+isrcs+aliases')

  const payload = (await fetchMusicBrainzJson(url, metadataOrigin)) as MusicBrainzRelease
  if (!payload.id || !payload.title) {
    throw new MusicProviderError(
      'MusicBrainz release response is missing required fields.',
      502,
      'MUSIC_PROVIDER_FAILED',
    )
  }
  return payload
}

function detailsFromRelease(
  detailMediaKey: string,
  release: MusicBrainzRelease,
  releaseGroupOverride?: MusicBrainzReleaseGroup,
): MusicAlbumDetails {
  const releaseGroup = releaseGroupOverride ?? release['release-group']
  if (!releaseGroup?.id || !releaseGroup.title) {
    throw new MusicProviderError(
      'MusicBrainz release response is missing release group fields.',
      502,
      'MUSIC_PROVIDER_FAILED',
    )
  }

  const groupCoverArt = releaseGroupCoverArt(releaseGroup.id)
  const searchItem = toMusicAlbumSearchItem(releaseGroup, groupCoverArt)
  if (!searchItem) {
    throw new MusicProviderError(
      'MusicBrainz release group response is missing required fields.',
      502,
      'MUSIC_PROVIDER_FAILED',
    )
  }

  const releases = releaseGroupOverride?.releases ?? [release]
  const media = toMusicMedia(release.media ?? [])
  const formats = [...new Set(media.map((item) => item.format).filter((format): format is string => Boolean(format)))]

  return {
    ...searchItem,
    detailMediaKey,
    releaseMbid: release.id ?? null,
    preferredRelease: toMusicReleaseSummary(release),
    releases: releases
      .map(toMusicReleaseSummary)
      .filter((item): item is MusicReleaseSummary => item !== null)
      .sort(compareReleaseSummaries),
    releaseDate: release.date || null,
    country: release.country || null,
    barcode: release.barcode || null,
    aliases: toMusicAliases([
      ...(releaseGroup.aliases ?? []),
      ...(release.aliases ?? []),
      ...getArtistAliases(release),
    ]),
    coverArt: mergeCoverArt(releaseCoverArt(release), groupCoverArt),
    formats,
    media,
  }
}

/**
 * Reads MusicBrainz. MusicBrainz asks each client for at most one request a second, so a direct
 * read waits its turn here. AirMeta keeps that pace for every instance itself and answers what it
 * has cached at once, so a read through it goes straight out; when AirMeta is too busy it answers
 * 503 with when to come back, and the read is tried again then.
 */
async function fetchMusicBrainzJson(url: URL, metadataOrigin?: string, signal?: AbortSignal): Promise<unknown> {
  if (url.hostname === MUSICBRAINZ_HOST)
    return enqueueMusicBrainzRequest(async () => readMusicBrainz(await sendMusicBrainz(url, signal)), signal)
  for (let attempt = 0; ; attempt += 1) {
    const response = await sendMusicBrainz(url, signal)
    signal?.throwIfAborted()
    const wait = retryAfterMs(response)
    if (response.status !== 503 || attempt >= MIRROR_BUSY_RETRIES || wait === null) {
      await throwIfMetadataBusy(response, url, metadataOrigin)
      return readMusicBrainz(response)
    }
    await new Promise((resolve) => setTimeout(resolve, wait))
  }
}

/** How long a busy mirror asks to be left alone, when it says and it is not too long to wait. */
function retryAfterMs(response: Response): number | null {
  const header = response.headers.get('Retry-After')
  const seconds = header === null ? Number.NaN : Number(header)
  if (!Number.isFinite(seconds) || seconds < 0) return null
  const ms = Math.max(seconds * 1000, MIRROR_MIN_RETRY_MS)
  return ms <= MIRROR_MAX_RETRY_MS ? ms : null
}

async function sendMusicBrainz(url: URL, signal?: AbortSignal): Promise<Response> {
  signal?.throwIfAborted()
  try {
    return await fetch(url, {
      signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': MUSICBRAINZ_USER_AGENT,
      },
    })
  } catch (error) {
    signal?.throwIfAborted()
    throw new MusicProviderError(
      error instanceof Error ? `MusicBrainz request failed: ${error.message}` : 'MusicBrainz request failed.',
      502,
      'MUSICBRAINZ_REQUEST_FAILED',
    )
  }
}

async function readMusicBrainz(response: Response): Promise<unknown> {
  if (response.status === 404) {
    throw new MusicProviderError('MusicBrainz resource not found.', 404, 'MUSIC_NOT_FOUND')
  }
  if (!response.ok) {
    const status = response.status === 429 ? 429 : 502
    throw new MusicProviderError(`MusicBrainz request failed: ${response.status}`, status, 'MUSICBRAINZ_REQUEST_FAILED')
  }
  return response.json()
}

async function fetchListenBrainzJson(url: URL, metadataOrigin?: string): Promise<unknown> {
  let response: Response
  try {
    response = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': MUSICBRAINZ_USER_AGENT,
      },
    })
  } catch (error) {
    throw new MusicProviderError(
      error instanceof Error ? `ListenBrainz request failed: ${error.message}` : 'ListenBrainz request failed.',
      502,
      'LISTENBRAINZ_REQUEST_FAILED',
    )
  }

  await throwIfMetadataBusy(response, url, metadataOrigin)
  if (!response.ok) {
    const status = response.status === 429 ? 429 : 502
    throw new MusicProviderError(
      `ListenBrainz request failed: ${response.status}`,
      status,
      'LISTENBRAINZ_REQUEST_FAILED',
    )
  }

  try {
    return await response.json()
  } catch (error) {
    throw new MusicProviderError(
      error instanceof Error
        ? `ListenBrainz returned invalid JSON: ${error.message}`
        : 'ListenBrainz returned invalid JSON.',
      502,
      'LISTENBRAINZ_REQUEST_FAILED',
    )
  }
}

async function enqueueMusicBrainzRequest<T>(request: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  const run = musicBrainzQueue.then(async () => {
    const now = Date.now()
    const delay = Math.max(0, nextMusicBrainzRequestAt - now)
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay))
    signal?.throwIfAborted()
    nextMusicBrainzRequestAt = Date.now() + MUSICBRAINZ_REQUEST_INTERVAL_MS
    return request()
  })
  musicBrainzQueue = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

function buildReleaseGroupSearchQuery(input: {
  q?: string
  query?: string
  artist?: string
  title?: string
  tag?: string
  releaseType?: string
  year?: string
}): string {
  const clauses = [`primarytype:${input.releaseType ?? 'album'}`]
  const query = input.query ?? input.q
  if (input.artist) clauses.push(`artist:"${escapeMusicBrainzQuery(input.artist)}"`)
  if (input.title) clauses.push(`releasegroup:"${escapeMusicBrainzQuery(input.title)}"`)
  if (input.tag) clauses.push(`tag:${escapeMusicBrainzQuery(input.tag)}`)
  if (input.year) clauses.push(`firstreleasedate:${escapeMusicBrainzQuery(input.year)}`)
  if (query) clauses.push(escapeMusicBrainzQuery(query))
  return clauses.join(' AND ')
}

function escapeMusicBrainzQuery(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

function parseMusicBrainzAlbumMediaKey(
  value: string,
): { resourceType: 'release-group' | 'release'; id: string } | null {
  const parts = parseMusicBrainzMediaKey(value)
  if (!parts) return null
  if (parts.resourceType !== 'release-group' && parts.resourceType !== 'release') return null
  if (!MBID_PATTERN.test(parts.mbid)) return null
  return { resourceType: parts.resourceType, id: parts.mbid }
}

function toMusicAlbumSearchItem(
  releaseGroup: MusicBrainzReleaseGroup,
  coverArt = emptyCoverArt(),
): MusicAlbumSearchItem | null {
  if (!releaseGroup.id || !releaseGroup.title) return null

  const artists = toArtistCredits(releaseGroup['artist-credit'] ?? [])
  return {
    mediaKey: buildMusicBrainzMediaKey('release-group', releaseGroup.id),
    provider: 'musicbrainz',
    resourceType: 'release-group',
    mbid: releaseGroup.id,
    releaseGroupMbid: releaseGroup.id,
    title: releaseGroup.title,
    artist: formatArtistCredit(artists) || null,
    artists,
    firstReleaseDate: releaseGroup['first-release-date'] || null,
    releaseYear: releaseGroup['first-release-date'] ? releaseGroup['first-release-date'].slice(0, 4) : null,
    releaseDate: releaseGroup['first-release-date'] || null,
    country: null,
    primaryType: releaseGroup['primary-type'] || null,
    secondaryTypes: releaseGroup['secondary-types'] ?? [],
    disambiguation: releaseGroup.disambiguation?.trim() || null,
    coverArt,
    scoreLabel: null,
  }
}

function toPopularMusicAlbumSearchItem(release: ListenBrainzTopRelease): MusicAlbumSearchItem | null {
  if (!release.release_mbid || !MBID_PATTERN.test(release.release_mbid) || !release.release_name) return null
  const artistName = release.artist_name?.trim() || null
  const artistMbid = release.artist_mbids?.find((mbid) => MBID_PATTERN.test(mbid)) ?? null
  const scoreLabel =
    typeof release.listen_count === 'number' && Number.isFinite(release.listen_count)
      ? compactNumber.format(release.listen_count)
      : null

  return {
    mediaKey: buildMusicBrainzMediaKey('release', release.release_mbid),
    provider: 'musicbrainz',
    resourceType: 'release',
    mbid: release.release_mbid,
    releaseGroupMbid: release.release_mbid,
    title: release.release_name,
    artist: artistName,
    artists: artistName ? [{ id: artistMbid, name: artistName, joinPhrase: '' }] : [],
    firstReleaseDate: null,
    releaseYear: null,
    releaseDate: null,
    country: null,
    primaryType: 'Album',
    secondaryTypes: [],
    disambiguation: release.listen_count ? `${release.listen_count.toLocaleString()} listens` : null,
    coverArt: getListenBrainzCoverArt(release),
    scoreLabel,
  }
}

function toPopularMusicRecordingSearchItem(recording: ListenBrainzTopRecording): MusicTrackSearchItem | null {
  const title = recording.track_name ?? recording.recording_name
  if (!recording.caa_release_mbid || !MBID_PATTERN.test(recording.caa_release_mbid) || !title) {
    return null
  }
  const artistName = recording.artist_name?.trim() || null
  const artistMbid = recording.artist_mbids?.find((mbid) => MBID_PATTERN.test(mbid)) ?? null
  const scoreLabel =
    typeof recording.listen_count === 'number' && Number.isFinite(recording.listen_count)
      ? compactNumber.format(recording.listen_count)
      : null

  const recordingMbid =
    recording.recording_mbid && MBID_PATTERN.test(recording.recording_mbid) ? recording.recording_mbid : null
  const fallbackId = encodeURIComponent(`${recording.caa_release_mbid}:${title}:${artistName ?? ''}`)

  return {
    mediaKey: recordingMbid ? `musicbrainz:recording:${recordingMbid}` : `listenbrainz:recording:${fallbackId}`,
    provider: 'musicbrainz',
    resourceType: 'recording',
    recordingMbid,
    releaseMediaKey: buildMusicBrainzMediaKey('release', recording.caa_release_mbid),
    releaseMbid: recording.caa_release_mbid,
    title,
    artist: artistName,
    artists: artistName ? [{ id: artistMbid, name: artistName, joinPhrase: '' }] : [],
    albumTitle: recording.release_name?.trim() || null,
    coverArt: getListenBrainzCoverArt(recording),
    durationMs: null,
    isrcs: [],
    scoreLabel,
  }
}

function getListenBrainzCoverArt(release: ListenBrainzTopRelease): MusicCoverArt {
  if (!release.caa_id || !release.caa_release_mbid || !MBID_PATTERN.test(release.caa_release_mbid)) {
    return emptyCoverArt()
  }
  const base = `${COVER_ART_ARCHIVE_IMAGE_BASE}/release/${release.caa_release_mbid}/${release.caa_id}`
  return {
    frontUrl: `${base}.jpg`,
    frontThumbnailUrl: `${base}-500.jpg`,
    backUrl: null,
    backThumbnailUrl: null,
  }
}

function toResourcePage<T>(results: T[], page: number, pageSize: number, totalResults?: number): ResourcePage<T> {
  const count =
    totalResults ?? (results.length === pageSize ? page * pageSize + 1 : (page - 1) * pageSize + results.length)
  return {
    results,
    page,
    totalPages: totalResults === undefined ? Math.max(page, Math.ceil(count / pageSize)) : Math.ceil(count / pageSize),
    totalResults: count,
  }
}

const compactNumber = new Intl.NumberFormat('en', {
  notation: 'compact',
  maximumFractionDigits: 1,
})

function toArtistCredits(credits: MusicBrainzArtistCredit[]): MusicArtistCredit[] {
  return credits
    .filter((credit) => credit.name || credit.artist?.name)
    .map((credit) => ({
      id: credit.artist?.id ?? null,
      name: credit.name ?? credit.artist?.name ?? '',
      joinPhrase: credit.joinphrase ?? '',
    }))
}

function formatArtistCredit(artists: MusicArtistCredit[]): string {
  return artists
    .map((artist) => `${artist.name}${artist.joinPhrase}`)
    .join('')
    .trim()
}

function selectPreferredRelease(releases: MusicBrainzRelease[]): MusicBrainzRelease | null {
  const official = releases.filter((release) => release.status === 'Official')
  return [...(official.length > 0 ? official : releases)].sort(compareReleases)[0] ?? null
}

function compareReleases(a: MusicBrainzRelease, b: MusicBrainzRelease): number {
  const date = compareNullableStrings(a.date, b.date)
  if (date !== 0) return date
  return compareNullableStrings(countryRank(a.country), countryRank(b.country))
}

function compareReleaseSummaries(a: MusicReleaseSummary, b: MusicReleaseSummary): number {
  return compareNullableStrings(a.date, b.date)
}

function compareNullableStrings(a: string | null | undefined, b: string | null | undefined): number {
  if (a && b) return a.localeCompare(b)
  if (a) return -1
  if (b) return 1
  return 0
}

function countryRank(country: string | undefined): string | null {
  if (!country) return null
  if (country === 'XW') return '0'
  if (country === 'US') return '1'
  if (country === 'GB') return '2'
  return `3-${country}`
}

function toMusicReleaseSummary(release: MusicBrainzRelease): MusicReleaseSummary | null {
  if (!release.id || !release.title) return null
  return {
    mediaKey: buildMusicBrainzMediaKey('release', release.id),
    mbid: release.id,
    title: release.title,
    date: release.date || null,
    country: release.country || null,
    status: release.status || null,
    barcode: release.barcode || null,
    formats: [
      ...new Set(
        (release.media ?? []).map((medium) => medium.format).filter((format): format is string => Boolean(format)),
      ),
    ],
  }
}

function toMusicAliases(aliases: MusicBrainzAlias[]): MusicAlias[] {
  const seen = new Set<string>()
  return aliases
    .filter((alias): alias is MusicBrainzAlias & { name: string } => Boolean(alias.name?.trim()))
    .map((alias) => ({
      name: alias.name.trim(),
      locale: alias.locale || null,
      primary: alias.primary === true || alias.primary === 'primary',
      type: alias.type || null,
    }))
    .filter((alias) => {
      const key = `${alias.locale ?? ''}:${alias.name}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .sort((a, b) => Number(b.primary) - Number(a.primary))
}

function getArtistAliases(release: MusicBrainzRelease): MusicBrainzAlias[] {
  return (release['artist-credit'] ?? []).flatMap((credit) => credit.artist?.aliases ?? [])
}

function toMusicMedia(media: MusicBrainzMedium[]): MusicMedium[] {
  return media
    .filter((medium) => typeof medium.position === 'number')
    .map((medium) => ({
      position: medium.position ?? 0,
      format: medium.format || null,
      title: medium.title || null,
      trackCount: medium['track-count'] ?? medium.tracks?.length ?? 0,
      tracks: toMusicTracks(medium.tracks ?? []),
    }))
    .sort((a, b) => a.position - b.position)
}

function toMusicTracks(tracks: MusicBrainzTrack[]): MusicTrack[] {
  return tracks
    .filter((track) => typeof track.position === 'number')
    .map((track) => ({
      position: track.position ?? 0,
      number: track.number || null,
      title: track.title || track.recording?.title || '',
      lengthMs: typeof track.length === 'number' ? track.length : null,
      recordingMbid: track.recording?.id ?? null,
      recordingMediaKey: track.recording?.id ? buildMusicBrainzMediaKey('recording', track.recording.id) : null,
      isrcs: track.recording?.isrcs ?? [],
    }))
    .sort((a, b) => a.position - b.position)
}

function emptyCoverArt(): MusicCoverArt {
  return {
    frontUrl: null,
    frontThumbnailUrl: null,
    backUrl: null,
    backThumbnailUrl: null,
  }
}

function mergeCoverArt(primary: MusicCoverArt, secondary: MusicCoverArt): MusicCoverArt {
  return {
    frontUrl: primary.frontUrl ?? secondary.frontUrl,
    frontThumbnailUrl: primary.frontThumbnailUrl ?? secondary.frontThumbnailUrl,
    backUrl: primary.backUrl ?? secondary.backUrl,
    backThumbnailUrl: primary.backThumbnailUrl ?? secondary.backThumbnailUrl,
  }
}

export const musicBrainzMusicProvider = {
  search: (targets, input, _artworkLimit?: number, _options?: MetadataReadOptions, metadataOrigin?: string) =>
    searchMusicAlbums(targets, { ...input, limit: input.pageSize, tag: input.genre }, metadataOrigin),
  discover: (targets, input, metadataOrigin?: string) => discoverMusicAlbums(targets, input, metadataOrigin),
  details: (targets, mediaKey, metadataOrigin?: string) => getMusicAlbumDetails(targets, mediaKey, metadataOrigin),
  album: (targets, mediaKey, metadataOrigin?: string) => getMusicAlbum(targets, mediaKey, metadataOrigin),
  artist: (targets, mediaKey, options?: { includeAlbums?: boolean }, metadataOrigin?: string) =>
    getMusicArtist(targets, mediaKey, metadataOrigin, options?.includeAlbums),
  async editions(targets, mediaKey, page, pageSize, metadataOrigin?: string) {
    const key = parseMusicBrainzMediaKey(mediaKey)
    if (key?.resourceType !== 'release-group')
      throw new MusicProviderError('An album identifier is required.', 400, 'INVALID_ALBUM_ID')
    const url = new URL(`${targets.musicbrainz.baseUrl}/release`)
    url.searchParams.set('fmt', 'json')
    url.searchParams.set('release-group', key.mbid)
    url.searchParams.set('inc', 'media')
    url.searchParams.set('offset', String((page - 1) * pageSize))
    url.searchParams.set('limit', String(pageSize))
    const payload = (await fetchMusicBrainzJson(url, metadataOrigin)) as {
      releases?: MusicBrainzRelease[]
      'release-count'?: number
    }
    if (!Array.isArray(payload.releases) || !Number.isInteger(payload['release-count'])) {
      throw new MusicProviderError(
        'MusicBrainz editions response is missing pagination metadata.',
        502,
        'MUSICBRAINZ_REQUEST_FAILED',
      )
    }
    const results = payload.releases
      .map(toMusicReleaseSummary)
      .filter((item): item is MusicReleaseSummary => item !== null)
    return toResourcePage(results, page, pageSize, payload['release-count'])
  },
  async recording(targets, mediaKey, metadataOrigin?: string): Promise<MusicRecordingDetails> {
    const key = parseMusicBrainzMediaKey(mediaKey)
    if (key?.resourceType !== 'recording')
      throw new MusicProviderError('A recording identifier is required.', 400, 'INVALID_RECORDING_ID')
    const url = new URL(`${targets.musicbrainz.baseUrl}/recording/${key.mbid}`)
    url.searchParams.set('fmt', 'json')
    url.searchParams.set('inc', 'artist-credits+releases+release-groups+isrcs')
    const payload = (await fetchMusicBrainzJson(url, metadataOrigin)) as MusicBrainzRecordingSearchItem & {
      isrcs?: string[]
    }
    if (payload.id !== key.mbid || !payload.title)
      throw new MusicProviderError('MusicBrainz recording response is invalid.', 502, 'MUSICBRAINZ_REQUEST_FAILED')
    const candidate = toRecordingCandidate(payload)
    const albumMbid = pickAlbum(candidate, null)
    const album = candidate.releases.find((release) => release.releaseGroupMbid === albumMbid)
    return {
      mediaKey,
      title: payload.title,
      artists: toArtistCredits(payload['artist-credit'] ?? []),
      durationMs: typeof payload.length === 'number' ? payload.length : null,
      isrcs: payload.isrcs ?? [],
      albumEditions: (payload.releases ?? []).flatMap((release) =>
        release.id && release.title
          ? [{ mediaKey: buildMusicBrainzMediaKey('release', release.id), title: release.title }]
          : [],
      ),
      album:
        album && albumMbid
          ? {
              mediaKey: buildMusicBrainzMediaKey('release-group', albumMbid),
              releaseGroupMbid: albumMbid,
              title: album.title,
              primaryType: album.primaryType,
              releaseYear: album.date?.slice(0, 4) || null,
              coverArt: releaseGroupCoverArt(albumMbid),
            }
          : null,
    }
  },
  async findRecordings(targets, input, metadataOrigin?: string): Promise<RecordingCandidate[]> {
    const clauses = [`recording:"${escapeMusicBrainzQuery(input.title)}"`]
    if (input.artist) clauses.push(`artist:"${escapeMusicBrainzQuery(input.artist)}"`)
    const url = new URL(`${targets.musicbrainz.baseUrl}/recording`)
    url.searchParams.set('fmt', 'json')
    url.searchParams.set('limit', String(RECORDING_SEARCH_LIMIT))
    url.searchParams.set('query', clauses.join(' AND '))
    const payload = (await fetchMusicBrainzJson(url, metadataOrigin)) as {
      recordings?: MusicBrainzRecordingSearchItem[]
    }
    if (!Array.isArray(payload.recordings)) {
      throw new MusicProviderError(
        'MusicBrainz recording search response is invalid.',
        502,
        'MUSICBRAINZ_REQUEST_FAILED',
      )
    }
    return payload.recordings.flatMap((recording) =>
      recording.id && recording.title ? [toRecordingCandidate(recording)] : [],
    )
  },
  async searchArtists(
    targets,
    query,
    _artworkLimit?: number,
    _options?: MetadataReadOptions,
    metadataOrigin?: string,
  ): Promise<MusicArtistSearchItem[]> {
    const url = new URL(`${targets.musicbrainz.baseUrl}/artist`)
    url.searchParams.set('fmt', 'json')
    url.searchParams.set('limit', String(CATALOG_SEARCH_LIMIT))
    url.searchParams.set(
      'query',
      `artist:"${escapeMusicBrainzQuery(query)}" OR alias:"${escapeMusicBrainzQuery(query)}"`,
    )
    const payload = (await fetchMusicBrainzJson(url, metadataOrigin, targets.musicbrainz.signal)) as {
      artists?: MusicBrainzArtist[]
    }
    return (payload.artists ?? []).flatMap((artist) =>
      artist.id && artist.name
        ? [
            {
              mediaKey: `musicbrainz:artist:${artist.id}`,
              name: artist.name,
              type: artist.type ?? null,
              country: artist.country ?? null,
              disambiguation: artist.disambiguation || null,
              photoUrl: null,
            },
          ]
        : [],
    )
  },
  async searchSongs(
    targets,
    query,
    _artworkLimit?: number,
    _options?: MetadataReadOptions,
    metadataOrigin?: string,
  ): Promise<MusicSongSearchItem[]> {
    const url = new URL(`${targets.musicbrainz.baseUrl}/recording`)
    url.searchParams.set('fmt', 'json')
    url.searchParams.set('limit', String(CATALOG_SEARCH_LIMIT))
    url.searchParams.set('query', escapeMusicBrainzQuery(query))
    const payload = (await fetchMusicBrainzJson(url, metadataOrigin, targets.musicbrainz.signal)) as {
      recordings?: MusicBrainzRecordingSearchItem[]
    }
    return (payload.recordings ?? []).flatMap((recording) => {
      if (!recording.id || !recording.title) return []
      const candidate = toRecordingCandidate(recording)
      const albumMbid = pickAlbum(candidate, null)
      const album = candidate.releases.find((release) => release.releaseGroupMbid === albumMbid)
      return [
        {
          mediaKey: buildMusicBrainzMediaKey('recording', recording.id),
          title: recording.title,
          artists: (recording['artist-credit'] ?? []).flatMap((credit) => (credit.name ? [credit.name] : [])),
          durationMs: candidate.lengthMs,
          disambiguation: candidate.disambiguation,
          album:
            album && albumMbid
              ? {
                  mediaKey: buildMusicBrainzMediaKey('release-group', albumMbid),
                  title: album.title,
                  releaseYear: album.date?.slice(0, 4) || null,
                }
              : null,
          coverUrl: album && albumMbid ? releaseGroupCoverArt(albumMbid).frontThumbnailUrl : null,
        },
      ]
    })
  },
  async probe(target, metadataOrigin?: string) {
    // A cheap read every MusicBrainz API answers: one release group of a well-known artist search.
    const url = new URL(`${target.baseUrl}/release-group`)
    url.searchParams.set('fmt', 'json')
    url.searchParams.set('limit', '1')
    url.searchParams.set('query', 'releasegroup:"Kind of Blue"')
    await fetchMusicBrainzJson(url, metadataOrigin)
  },
} satisfies MusicProvider

export function createMusicBrainzMusicProvider(metadataOrigin?: string): MusicProvider {
  const provider = musicBrainzMusicProvider
  return {
    search: (targets, input) => provider.search(targets, input, undefined, undefined, metadataOrigin),
    discover: (targets, input) => provider.discover(targets, input, metadataOrigin),
    details: (targets, key) => provider.details(targets, key, metadataOrigin),
    album: (targets, key) => provider.album(targets, key, metadataOrigin),
    artist: (targets, key, options) => provider.artist(targets, key, options, metadataOrigin),
    editions: (targets, key, page, pageSize) => provider.editions(targets, key, page, pageSize, metadataOrigin),
    recording: (targets, key) => provider.recording(targets, key, metadataOrigin),
    findRecordings: (targets, input) => provider.findRecordings(targets, input, metadataOrigin),
    searchArtists: (targets, query) => provider.searchArtists(targets, query, undefined, undefined, metadataOrigin),
    searchSongs: (targets, query) => provider.searchSongs(targets, query, undefined, undefined, metadataOrigin),
    probe: (target) => provider.probe(target, metadataOrigin),
  }
}

function toRecordingCandidate(recording: MusicBrainzRecordingSearchItem): RecordingCandidate {
  return {
    mbid: recording.id ?? '',
    title: recording.title ?? '',
    disambiguation: recording.disambiguation || null,
    artists: (recording['artist-credit'] ?? []).flatMap((credit) =>
      [credit.name, credit.artist?.name].filter((name): name is string => Boolean(name)),
    ),
    lengthMs: typeof recording.length === 'number' ? recording.length : null,
    releases: (recording.releases ?? []).flatMap((release) => {
      const group = release['release-group']
      return group?.id
        ? [
            {
              releaseGroupMbid: group.id,
              title: group.title ?? release.title ?? '',
              primaryType: group['primary-type'] ?? null,
              secondaryTypes: group['secondary-types'] ?? [],
              status: release.status ?? null,
              date: release.date || null,
            },
          ]
        : []
    }),
  }
}
