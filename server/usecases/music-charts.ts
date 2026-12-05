import { generateUuidV7 } from '@server/domain/uuidv7'
import { parseMediaKey, parseMusicBrainzArtistKey } from '@shared/media-key'
import {
  MUSIC_CHART_GENRES,
  MUSIC_DISCOVER_RAIL_GENRES,
  type MusicChartId,
  SPOTIFY_CHART_COUNTRIES,
} from '@shared/music-charts'
import {
  MUSIC_ID_SOURCES,
  MUSIC_ID_TYPES,
  type MusicChartItem,
  type MusicIdSource,
  type MusicIdType,
  type ResourcePage,
} from '@shared/types'
import type { Deps } from './deps'
import { addonSources } from './metadata-addon-state'
import { metadataCooldownUntil, noteMetadataBusy } from './metadata-cooldown'
import { findFanartArtistPhotos } from './music-artwork'
import {
  type MusicChartProvider,
  type MusicChartQuery,
  type MusicChartSnapshotKey,
  type MusicChartSnapshotRecord,
  type MusicCountryChartQuery,
  type MusicIdMatch,
  type MusicIdQuery,
  MusicProviderError,
  type SpotifyChartQuery,
} from './ports'
import { MetadataBusyError } from './resource-errors'

export type MusicChartDeps = Partial<
  Pick<
    Deps,
    | 'metadataCloud'
    | 'metadataSettingsRepo'
    | 'metadataAddons'
    | 'musicCharts'
    | 'musicCountryCharts'
    | 'spotifyCharts'
    | 'musicIds'
    | 'musicChartSnapshotsRepo'
    | 'dispatchLanesRepo'
    | 'instanceSettingsRepo'
  >
>

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
const WEEK_MS = 7 * DAY_MS
export const MUSIC_CHART_RECENT_READ_MS = 2 * WEEK_MS
const RETAINED_PAGE_SIZES = new Set([20, 50])

/** How long each chart's snapshot stays fresh before the background job refreshes it. */
export const MUSIC_CHART_FRESHNESS_MS: Record<MusicChartId, number> = {
  'albums-top': DAY_MS,
  'songs-top': DAY_MS,
  'artists-top': DAY_MS,
  'albums-new': WEEK_MS,
  'albums-country': DAY_MS,
  'songs-country': DAY_MS,
  'songs-spotify': DAY_MS,
}

/** How many resolved entries a chart snapshot holds (matches AirMeta's 50-item batch). */
export const MUSIC_CHART_SNAPSHOT_SIZE = 50

/** Maximum number of charts one scheduled refresh run builds from AirMeta. */
const MUSIC_CHART_REFRESH_LIMIT = 4
const REFRESH_READ_BUDGET = 60

// AirMeta counts each batch member separately. These are worst-case read counts, before cache hits.
function estimatedChartReads({ chartId, scope }: MusicChartSnapshotKey): number {
  const pageSize = Number(scope.split(':')[2] ?? MUSIC_CHART_SNAPSHOT_SIZE)
  if (chartId === 'songs-spotify') return 2 + 3 * pageSize
  return 1 + pageSize + (chartId === 'artists-top' ? 10 : 0)
}

const REFRESH_LANE_KEY = 'music-chart-snapshots'
const REFRESH_LEASE_MS = 10 * 60 * 1000

/**
 * Core charts kept warm on every instance: Music › Discover's opening rails (new releases, global
 * top albums/songs/artists, opening genre rails) and Admin › Sources chart samples. Any other
 * chart a member opens is kept on first request and refreshed on its cadence too.
 */
export const CORE_MUSIC_CHART_SNAPSHOTS: readonly MusicChartSnapshotKey[] = [
  { chartId: 'albums-new', scope: '' },
  { chartId: 'albums-top', scope: '0' },
  { chartId: 'songs-top', scope: '0' },
  { chartId: 'artists-top', scope: '0' },
  ...(['albums', 'songs', 'artists'] as const).flatMap((kind) =>
    MUSIC_CHART_GENRES.filter(({ key }) => MUSIC_DISCOVER_RAIL_GENRES[kind].includes(key)).map(({ id }) => ({
      chartId: `${kind}-top` as const,
      scope: String(id),
    })),
  ),
  { chartId: 'albums-country', scope: 'us' },
  { chartId: 'songs-country', scope: 'cn' },
  { chartId: 'songs-country', scope: 'us' },
  ...SPOTIFY_CHART_COUNTRIES.map((scope) => ({ chartId: 'songs-spotify' as const, scope })),
]

export interface MusicChartRefreshResult {
  refreshed: number
  failed: number
  acquired: boolean
  coolingDown: boolean
}

/** Reads a kept snapshot's entries without asking AirMeta, or null when none has been kept yet. */
export async function readKeptChartSnapshot(
  deps: MusicChartDeps,
  key: MusicChartSnapshotKey,
): Promise<MusicChartItem[] | null> {
  const snapshot = await deps.musicChartSnapshotsRepo?.get(key)
  return snapshot ? snapshot.entries : null
}

/**
 * One page of a Deezer chart. Views read the kept D1 snapshot; a chart never read before is built
 * in one bounded pass and kept.
 */
export async function readMusicChart(
  deps: MusicChartDeps,
  query: MusicChartQuery,
): Promise<ResourcePage<MusicChartItem>> {
  const chartId: MusicChartId =
    query.kind === 'tracks' ? 'songs-top' : query.kind === 'artists' ? 'artists-top' : 'albums-top'
  return readChartThroughSnapshot(
    deps,
    { chartId, scope: String(query.genreId) },
    { page: query.page, pageSize: query.pageSize },
    (page, pageSize) => fetchMusicChart(deps, { ...query, page, pageSize }),
  )
}

/** One page of Deezer's newest releases, served from its kept snapshot. */
export async function readNewMusicReleases(
  deps: MusicChartDeps,
  input: { page: number; pageSize: number },
): Promise<ResourcePage<MusicChartItem>> {
  return readChartThroughSnapshot(deps, { chartId: 'albums-new', scope: '' }, input, (page, pageSize) =>
    fetchNewMusicReleases(deps, { page, pageSize }),
  )
}

/** One page of Apple Music's most played albums or songs in a country, served from its kept snapshot. */
export async function readCountryMusicChart(
  deps: MusicChartDeps,
  query: MusicCountryChartQuery,
): Promise<ResourcePage<MusicChartItem>> {
  const chartId: MusicChartId = query.kind === 'songs' ? 'songs-country' : 'albums-country'
  return readChartThroughSnapshot(
    deps,
    { chartId, scope: query.country },
    { page: query.page, pageSize: query.pageSize },
    (page, pageSize) => fetchCountryMusicChart(deps, { ...query, page, pageSize }),
  )
}

/**
 * One page of Spotify's daily song chart of a country, from kworb.net, served from its kept
 * snapshot with covers and MusicBrainz ids already resolved.
 */
export async function readSpotifyChart(
  deps: MusicChartDeps,
  query: SpotifyChartQuery,
): Promise<ResourcePage<MusicChartItem>> {
  return readChartThroughSnapshot(
    deps,
    { chartId: 'songs-spotify', scope: query.country },
    { page: query.page, pageSize: query.pageSize },
    (page, pageSize) => fetchSpotifyChart(deps, { ...query, page, pageSize }),
  )
}

/**
 * Refreshes up to `limit` stale or missing music chart snapshots in D1, one run at a time,
 * stopping immediately whenever AirMeta is cooling down.
 */
export async function refreshMusicChartSnapshots(
  deps: MusicChartDeps,
  options: { now?: () => number; limit?: number; core?: readonly MusicChartSnapshotKey[] } = {},
): Promise<MusicChartRefreshResult> {
  const repo = deps.musicChartSnapshotsRepo
  if (!repo) return { refreshed: 0, failed: 0, acquired: false, coolingDown: false }

  const now = options.now ?? Date.now
  const limit = options.limit ?? MUSIC_CHART_REFRESH_LIMIT
  const core = options.core ?? CORE_MUSIC_CHART_SNAPSHOTS

  if ((await currentCooldownUntil(deps, now())) !== null) {
    return { refreshed: 0, failed: 0, acquired: false, coolingDown: true }
  }

  const owner = generateUuidV7(now())
  if (deps.dispatchLanesRepo) {
    const acquiredAtMs = now()
    const lease = await deps.dispatchLanesRepo.acquire(
      REFRESH_LANE_KEY,
      owner,
      new Date(acquiredAtMs).toISOString(),
      new Date(acquiredAtMs + REFRESH_LEASE_MS).toISOString(),
    )
    if (!lease.acquired) return { refreshed: 0, failed: 0, acquired: false, coolingDown: false }
  }

  let refreshed = 0
  let failed = 0
  let coolingDown = false
  try {
    const targets = await pickRefreshTargets(repo, now(), limit, core)
    let reads = 0
    for (const target of targets) {
      const cost = estimatedChartReads(target)
      // An expensive chart gets the entire run so it cannot block the queue forever.
      if (options.limit === undefined && reads > 0 && reads + cost > REFRESH_READ_BUDGET) break
      reads += cost
      if ((await currentCooldownUntil(deps, now())) !== null) {
        coolingDown = true
        break
      }
      try {
        const page = await buildChartSnapshot(deps, target)
        const refreshedAt = now()
        await repo.save({
          id: generateUuidV7(refreshedAt),
          chartId: target.chartId,
          scope: target.scope,
          entries: page.results,
          totalResults: page.totalResults,
          refreshedAt,
          nextRefreshAt: refreshedAt + MUSIC_CHART_FRESHNESS_MS[target.chartId],
          now: refreshedAt,
        })
        refreshed += 1
        if ((await currentCooldownUntil(deps, now())) !== null) {
          coolingDown = true
          break
        }
      } catch (error) {
        if (error instanceof MetadataBusyError) {
          if (deps.instanceSettingsRepo) {
            await noteMetadataBusy({ instanceSettingsRepo: deps.instanceSettingsRepo }, error, now())
          }
          coolingDown = true
          break
        }
        failed += 1
        await recordChartFailure(repo, target, target.existing, now())
      }
    }
  } finally {
    const releasedAt = new Date(now()).toISOString()
    await deps.dispatchLanesRepo?.release(REFRESH_LANE_KEY, owner, releasedAt, releasedAt)
  }
  return { refreshed, failed, acquired: true, coolingDown }
}

async function pickRefreshTargets(
  repo: NonNullable<MusicChartDeps['musicChartSnapshotsRepo']>,
  now: number,
  limit: number,
  core: readonly MusicChartSnapshotKey[],
): Promise<Array<MusicChartSnapshotKey & { existing: MusicChartSnapshotRecord | null }>> {
  if (limit <= 0) return []
  const due = await repo.listDue(now, limit, now - MUSIC_CHART_RECENT_READ_MS, core)
  const queued = due.filter((record) => record.refreshedAt === null && record.lastReadAt !== null)
  const missing = (await Promise.all(core.map(async (key) => ((await repo.get(key)) ? null : key))))
    .filter((key) => key !== null)
    .map((key) => ({ ...key, existing: null }))
  const existing = (record: MusicChartSnapshotRecord) => ({
    chartId: record.chartId,
    scope: record.scope,
    existing: record,
  })
  return [...queued.map(existing), ...missing, ...due.filter((record) => !queued.includes(record)).map(existing)].slice(
    0,
    limit,
  )
}

async function recordChartFailure(
  repo: NonNullable<MusicChartDeps['musicChartSnapshotsRepo']>,
  key: MusicChartSnapshotKey,
  existing: MusicChartSnapshotRecord | null,
  failedAt: number,
  lastReadAt?: number,
): Promise<void> {
  await repo.recordFailure({
    chartId: key.chartId,
    scope: key.scope,
    id: generateUuidV7(failedAt),
    failedAt,
    lastReadAt,
    nextRefreshAt: failedAt + failureBackoffMs((existing?.consecutiveFailures ?? 0) + 1),
  })
}

async function readChartThroughSnapshot(
  deps: MusicChartDeps,
  key: MusicChartSnapshotKey,
  paging: { page: number; pageSize: number },
  buildLive: (page: number, pageSize: number) => Promise<ResourcePage<MusicChartItem>>,
): Promise<ResourcePage<MusicChartItem>> {
  const repo = deps.musicChartSnapshotsRepo
  if (!repo) return buildLive(paging.page, paging.pageSize)
  const now = Date.now()
  const start = (paging.page - 1) * paging.pageSize
  const prefix = await repo.get(key)
  if (prefix?.refreshedAt != null && start >= prefix.totalResults) {
    return snapshotPage([], prefix.totalResults, paging)
  }
  if (prefix?.refreshedAt === null && prefix.nextRefreshAt > now) {
    if (prefix.lastReadAt === null || prefix.lastReadAt < now - HOUR_MS) await repo.markRead(key, now)
    return { ...snapshotPage([], 0, paging), pending: true }
  }
  const usePrefix =
    start + paging.pageSize <= MUSIC_CHART_SNAPSHOT_SIZE ||
    (prefix?.refreshedAt != null && prefix.totalResults <= MUSIC_CHART_SNAPSHOT_SIZE)
  const retain = usePrefix || RETAINED_PAGE_SIZES.has(paging.pageSize)
  const snapshotKey = usePrefix ? key : { ...key, scope: `${key.scope}:${paging.page}:${paging.pageSize}` }
  const existing = usePrefix ? prefix : retain ? await repo.get(snapshotKey) : null
  const offset = usePrefix ? start : 0
  if (existing && (existing.refreshedAt !== null || existing.nextRefreshAt > now)) {
    if (existing.lastReadAt === null || existing.lastReadAt < now - HOUR_MS) await repo.markRead(snapshotKey, now)
    const page = snapshotPage(existing.entries.slice(offset, offset + paging.pageSize), existing.totalResults, paging)
    return existing.refreshedAt === null ? { ...page, pending: true } : page
  }
  const pending = async () => {
    await repo.enqueue(snapshotKey, generateUuidV7(now), now)
    return { ...snapshotPage([], 0, paging), pending: true }
  }
  const owner = generateUuidV7(now)
  const lanes = deps.dispatchLanesRepo
  if (lanes) {
    const lease = await lanes.acquire(
      REFRESH_LANE_KEY,
      owner,
      new Date(now).toISOString(),
      new Date(now + REFRESH_LEASE_MS).toISOString(),
    )
    if (!lease.acquired) return pending()
  }
  try {
    const latest = await repo.get(snapshotKey)
    if (latest?.refreshedAt != null) {
      await repo.markRead(snapshotKey, now)
      return snapshotPage(latest.entries.slice(offset, offset + paging.pageSize), latest.totalResults, paging)
    }
    if ((latest && latest.nextRefreshAt > Date.now()) || (await currentCooldownUntil(deps, Date.now())) !== null) {
      return pending()
    }
    let built: ResourcePage<MusicChartItem>
    try {
      built = await buildLive(usePrefix ? 1 : paging.page, usePrefix ? MUSIC_CHART_SNAPSHOT_SIZE : paging.pageSize)
    } catch (error) {
      if (error instanceof MetadataBusyError) {
        if (deps.instanceSettingsRepo)
          await noteMetadataBusy({ instanceSettingsRepo: deps.instanceSettingsRepo }, error, Date.now())
        return pending()
      }
      // A failed out-of-range request must not create a refresh target.
      if (retain && (usePrefix || existing || (prefix && start < prefix.totalResults))) {
        await recordChartFailure(repo, snapshotKey, existing, Date.now(), now)
      }
      throw error
    }
    const refreshedAt = Date.now()
    if (retain && (usePrefix || start < built.totalResults)) {
      await repo.save({
        id: generateUuidV7(refreshedAt),
        ...snapshotKey,
        entries: built.results,
        totalResults: built.totalResults,
        refreshedAt,
        nextRefreshAt: refreshedAt + MUSIC_CHART_FRESHNESS_MS[key.chartId],
        lastReadAt: now,
        now: refreshedAt,
      })
    }
    return snapshotPage(built.results.slice(offset, offset + paging.pageSize), built.totalResults, paging)
  } finally {
    const released = new Date().toISOString()
    await lanes?.release(REFRESH_LANE_KEY, owner, released, released)
  }
}

function snapshotPage(
  results: MusicChartItem[],
  totalResults: number,
  { page, pageSize }: { page: number; pageSize: number },
): ResourcePage<MusicChartItem> {
  return { results, page, totalPages: Math.max(1, Math.ceil(totalResults / pageSize)), totalResults }
}

function buildChartSnapshot(
  deps: MusicChartDeps,
  { chartId, scope: snapshotScope }: MusicChartSnapshotKey,
): Promise<ResourcePage<MusicChartItem>> {
  const [scope, page = '1', pageSize = String(MUSIC_CHART_SNAPSHOT_SIZE)] = snapshotScope.split(':')
  const paging = { page: Number(page), pageSize: Number(pageSize) }
  switch (chartId) {
    case 'albums-new':
      return fetchNewMusicReleases(deps, paging)
    case 'albums-top':
      return fetchMusicChart(deps, { kind: 'albums', genreId: Number(scope) || 0, ...paging })
    case 'songs-top':
      return fetchMusicChart(deps, { kind: 'tracks', genreId: Number(scope) || 0, ...paging })
    case 'artists-top':
      return fetchMusicChart(deps, { kind: 'artists', genreId: Number(scope) || 0, ...paging })
    case 'albums-country':
      return fetchCountryMusicChart(deps, { country: scope, kind: 'albums', ...paging })
    case 'songs-country':
      return fetchCountryMusicChart(deps, { country: scope, kind: 'songs', ...paging })
    case 'songs-spotify':
      return fetchSpotifyChart(deps, { country: scope, ...paging })
  }
}

function failureBackoffMs(failures: number): number {
  return Math.min(DAY_MS, HOUR_MS * 2 ** Math.max(0, failures - 1))
}

function currentCooldownUntil(deps: MusicChartDeps, now: number): Promise<number | null> {
  return deps.instanceSettingsRepo
    ? metadataCooldownUntil({ instanceSettingsRepo: deps.instanceSettingsRepo }, now)
    : Promise.resolve(null)
}

async function fetchMusicChart(deps: MusicChartDeps, query: MusicChartQuery): Promise<ResourcePage<MusicChartItem>> {
  const page = await withPageKeys(deps, await read(deps, (charts) => charts.chart(query)))
  const missing = page.results.flatMap((item) => {
    const mbid = item.resourceType === 'artist' && !item.thumbnailUrl ? parseMusicBrainzArtistKey(item.pageKey) : null
    return mbid ? [{ key: item.pageKey, mbid }] : []
  })
  const photos = await findFanartArtistPhotos(deps, missing)
  if (photos.size === 0) return page
  return {
    ...page,
    results: page.results.map((item) => {
      const photo = item.resourceType === 'artist' ? photos.get(item.pageKey) : undefined
      return photo ? { ...item, imageUrl: photo.imageUrl, thumbnailUrl: photo.thumbnailUrl } : item
    }),
  }
}

async function fetchNewMusicReleases(
  deps: MusicChartDeps,
  input: { page: number; pageSize: number },
): Promise<ResourcePage<MusicChartItem>> {
  return withPageKeys(deps, await read(deps, (charts) => charts.newReleases(input)))
}

async function fetchCountryMusicChart(
  deps: MusicChartDeps,
  query: MusicCountryChartQuery,
): Promise<ResourcePage<MusicChartItem>> {
  const charts = deps.musicCountryCharts
  if (!charts || !(await addonSources(deps, 'applemusic'))) {
    throw new MusicProviderError('Apple Music cannot be read now.', 503, 'APPLE_MUSIC_UNAVAILABLE')
  }
  return withPageKeys(deps, await guard('Apple Music', 'APPLE_MUSIC_FAILED', () => charts.chart(query)))
}

async function fetchSpotifyChart(
  deps: MusicChartDeps,
  query: SpotifyChartQuery,
): Promise<ResourcePage<MusicChartItem>> {
  const charts = deps.spotifyCharts
  if (!charts || !(await addonSources(deps, 'kworb'))) {
    throw new MusicProviderError('kworb.net cannot be read now.', 503, 'KWORB_UNAVAILABLE')
  }
  const [page, deezer, appleMusic] = await Promise.all([
    guard('kworb.net', 'KWORB_FAILED', () => charts.chart(query)),
    addonSources(deps, 'deezer'),
    addonSources(deps, 'applemusic'),
  ])
  const matches = await matchEntries(deps, page.results)
  const songs = page.results.map((item, index) => ({
    item: withPageKey(item, matches[index]),
    releaseGroup: matches[index]?.musicbrainz?.releaseGroup ?? null,
  }))
  const results = await charts
    .covers({ country: query.country, songs, withDeezer: Boolean(deezer), withAppleMusic: Boolean(appleMusic) })
    .catch((error) => {
      if (error instanceof MetadataBusyError) throw error
      return songs.map((song) => song.item)
    })
  return { ...page, results }
}

/** The entry by its id on its source, as its page key names it before it is matched. */
function sourceOf(item: MusicChartItem): MusicIdQuery | null {
  const parts = parseMediaKey(item.pageKey)
  const source = parts?.provider as MusicIdSource
  const type = parts?.resourceType as MusicIdType
  if (!parts || !MUSIC_ID_SOURCES.includes(source) || !MUSIC_ID_TYPES.includes(type)) return null
  return { source, type, id: parts.id, title: item.title, ...(item.artist ? { artist: item.artist } : {}) }
}

/**
 * What AirMeta has matched each entry to, in order, read in one batch; nothing for any entry while
 * AirMeta cannot answer, so the chart still shows.
 */
async function matchEntries(deps: MusicChartDeps, items: MusicChartItem[]): Promise<(MusicIdMatch | null)[]> {
  const queries = items.map(sourceOf)
  const asked = queries.filter((query): query is MusicIdQuery => query !== null)
  if (!deps.musicIds || asked.length === 0) return items.map(() => null)
  const answers = await deps.musicIds.match(asked).catch((error) => {
    if (error instanceof MetadataBusyError) throw error
    return []
  })
  let next = 0
  return queries.map((query) => (query ? (answers[next++] ?? null) : null))
}

/** The entry keyed by the MusicBrainz recording, release group or artist it is, when matched. */
function withPageKey(item: MusicChartItem, match: MusicIdMatch | null): MusicChartItem {
  const ids = match?.musicbrainz
  const [type, mbid] =
    item.resourceType === 'track'
      ? ['recording', ids?.recording]
      : item.resourceType === 'album'
        ? ['release-group', ids?.releaseGroup]
        : ['artist', ids?.artist]
  return mbid ? { ...item, pageKey: `musicbrainz:${type}:${mbid}` } : item
}

/** The page with each entry keyed by its MusicBrainz match. */
async function withPageKeys(
  deps: MusicChartDeps,
  page: ResourcePage<MusicChartItem>,
): Promise<ResourcePage<MusicChartItem>> {
  const matches = await matchEntries(deps, page.results)
  return { ...page, results: page.results.map((item, index) => withPageKey(item, matches[index])) }
}

async function read(
  deps: MusicChartDeps,
  load: (charts: MusicChartProvider) => Promise<ResourcePage<MusicChartItem>>,
): Promise<ResourcePage<MusicChartItem>> {
  const charts = deps.musicCharts
  if (!charts || !(await addonSources(deps, 'deezer'))) {
    throw new MusicProviderError('Deezer cannot be read now.', 503, 'DEEZER_UNAVAILABLE')
  }
  return guard('Deezer', 'DEEZER_FAILED', () => load(charts))
}

/** Reports a failure that is not already the provider's own as the provider being unreachable. */
async function guard<T>(name: string, code: string, load: () => Promise<T>): Promise<T> {
  try {
    return await load()
  } catch (error) {
    if (error instanceof MusicProviderError || error instanceof MetadataBusyError) throw error
    throw new MusicProviderError(`${name} could not be reached: ${String(error)}`, 502, code)
  }
}
