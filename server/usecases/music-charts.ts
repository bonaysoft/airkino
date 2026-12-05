import { generateUuidV7 } from '@server/domain/uuidv7'
import { parseMediaKey, parseMusicBrainzArtistKey } from '@shared/media-key'
import type { MusicChartId } from '@shared/music-charts'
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
import { findFanartArtistPhotos, MAX_FANART_PHOTOS } from './music-artwork'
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
    | 'defer'
  >
>

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
const WEEK_MS = 7 * DAY_MS
export const MUSIC_CHART_RECENT_READ_MS = 2 * WEEK_MS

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

const REFRESH_LANE_KEY = 'music-chart-snapshots'
const REFRESH_LEASE_MS = 10 * 60 * 1000
const REFRESH_INTERVAL_MS = 60_000
const CHART_READ_BUDGET = 50

/** One chart feed, plus the maximum enrichment reads per entry. Spotify also reads one Apple feed. */
function enrichmentLimit(chartId: MusicChartId): number {
  if (chartId === 'songs-spotify') return Math.floor((CHART_READ_BUDGET - 2) / 3)
  return CHART_READ_BUDGET - 1 - (chartId === 'artists-top' ? MAX_FANART_PHOTOS : 0)
}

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

type ChartPaging = { page: number; pageSize: number; snapshot?: 'kept' }

/** One page of the Deezer chart. The first read keeps the provider’s rows and artwork. */
export function readMusicChart(
  deps: MusicChartDeps,
  query: MusicChartQuery & ChartPaging,
): Promise<ResourcePage<MusicChartItem>> {
  const chartId = query.kind === 'tracks' ? 'songs-top' : query.kind === 'artists' ? 'artists-top' : 'albums-top'
  return readChartThroughSnapshot(deps, { chartId, scope: String(query.genreId) }, query)
}

export function readNewMusicReleases(deps: MusicChartDeps, input: ChartPaging): Promise<ResourcePage<MusicChartItem>> {
  return readChartThroughSnapshot(deps, { chartId: 'albums-new', scope: '' }, input)
}

export function readCountryMusicChart(
  deps: MusicChartDeps,
  query: MusicCountryChartQuery & ChartPaging,
): Promise<ResourcePage<MusicChartItem>> {
  const chartId = query.kind === 'songs' ? 'songs-country' : 'albums-country'
  return readChartThroughSnapshot(deps, { chartId, scope: query.country }, query)
}

export function readSpotifyChart(
  deps: MusicChartDeps,
  query: SpotifyChartQuery & ChartPaging,
): Promise<ResourcePage<MusicChartItem>> {
  return readChartThroughSnapshot(deps, { chartId: 'songs-spotify', scope: query.country }, query)
}

/** Builds one recently viewed chart per minute across the instance. */
export async function refreshMusicChartSnapshots(
  deps: MusicChartDeps,
  options: { now?: () => number } = {},
): Promise<MusicChartRefreshResult> {
  const repo = deps.musicChartSnapshotsRepo
  const lanes = deps.dispatchLanesRepo
  const idle = { refreshed: 0, failed: 0, acquired: false, coolingDown: false }
  if (!repo || !lanes) return idle

  const now = options.now ?? Date.now
  const startedAt = now()
  const [due] = await repo.listDue(startedAt, 1, startedAt - MUSIC_CHART_RECENT_READ_MS, REFRESH_LANE_KEY)
  if (!due) return idle
  if ((await currentCooldownUntil(deps, now())) !== null) return { ...idle, coolingDown: true }

  const owner = generateUuidV7(startedAt)
  const lease = await lanes.acquire(
    REFRESH_LANE_KEY,
    owner,
    new Date(startedAt).toISOString(),
    new Date(startedAt + REFRESH_LEASE_MS).toISOString(),
  )
  if (!lease.acquired) return idle

  let attempted = false
  let releaseChart: (() => Promise<void>) | null = null
  try {
    releaseChart = await claimChartBuild(deps, due)
    if (!releaseChart) return { ...idle, acquired: true }
    const target = await repo.get(due)
    const claimedAt = now()
    if (
      !target ||
      target.lastReadAt === null ||
      target.lastReadAt < claimedAt - MUSIC_CHART_RECENT_READ_MS ||
      target.nextRefreshAt > claimedAt
    )
      return { ...idle, acquired: true }
    if ((await currentCooldownUntil(deps, claimedAt)) !== null) return { ...idle, acquired: true, coolingDown: true }

    try {
      attempted = true
      const page = await buildChartSnapshot(deps, target, target.refreshedAt !== null)
      const refreshedAt = now()
      await repo.save({
        id: target.id,
        chartId: target.chartId,
        scope: target.scope,
        entries: page.results,
        totalResults: page.totalResults,
        refreshedAt,
        nextRefreshAt: refreshedAt + MUSIC_CHART_FRESHNESS_MS[target.chartId],
        now: refreshedAt,
      })
      return {
        refreshed: 1,
        failed: 0,
        acquired: true,
        coolingDown: (await currentCooldownUntil(deps, now())) !== null,
      }
    } catch (error) {
      const busy = await recordBuildFailure(deps, repo, target, target, error, now())
      return { refreshed: 0, failed: 1, acquired: true, coolingDown: busy }
    }
  } finally {
    try {
      await releaseChart?.()
    } finally {
      const releasedAt = now()
      await lanes.release(
        REFRESH_LANE_KEY,
        owner,
        new Date(releasedAt + (attempted ? REFRESH_INTERVAL_MS : 0)).toISOString(),
        new Date(releasedAt).toISOString(),
      )
    }
  }
}

async function readChartThroughSnapshot(
  deps: MusicChartDeps,
  key: MusicChartSnapshotKey,
  paging: ChartPaging,
): Promise<ResourcePage<MusicChartItem>> {
  const repo = deps.musicChartSnapshotsRepo
  if (!repo) throw new MusicProviderError('Chart snapshots are unavailable.', 503, 'CHART_SNAPSHOTS_UNAVAILABLE')
  const now = Date.now()
  const start = (paging.page - 1) * paging.pageSize
  const prefix = await repo.get(key)
  if (prefix?.refreshedAt != null && start >= prefix.totalResults) {
    return snapshotPage([], prefix.totalResults, paging)
  }
  const usePrefix =
    start + paging.pageSize <= MUSIC_CHART_SNAPSHOT_SIZE ||
    (prefix?.refreshedAt != null && prefix.totalResults <= MUSIC_CHART_SNAPSHOT_SIZE)
  const snapshotKey = usePrefix ? key : { ...key, scope: `${key.scope}:${paging.page}:${paging.pageSize}` }
  const existing = usePrefix ? prefix : await repo.get(snapshotKey)
  const offset = usePrefix ? start : 0
  if (paging.snapshot === 'kept') {
    return existing?.refreshedAt != null
      ? snapshotPage(existing.entries.slice(offset, offset + paging.pageSize), existing.totalResults, paging)
      : snapshotPage([], 0, paging)
  }

  if (existing?.refreshedAt != null) {
    if (existing.lastReadAt === null || existing.lastReadAt < now - HOUR_MS) await repo.markRead(snapshotKey, now)
    if (existing.nextRefreshAt <= now) deferChartRefresh(deps)
    return keptPage(existing, paging, offset)
  }
  if (existing?.lastErrorAt != null && existing.nextRefreshAt > now) {
    if (existing.lastReadAt === null || existing.lastReadAt < now - HOUR_MS) await repo.markRead(snapshotKey, now)
    throw chartReadFailed()
  }
  return readColdChart(deps, snapshotKey, paging, offset)
}

function chartReadFailed() {
  return new MusicProviderError('The chart could not be read.', 502, 'CHART_REFRESH_FAILED')
}

function keptPage(snapshot: MusicChartSnapshotRecord, paging: ChartPaging, offset: number) {
  return snapshotPage(snapshot.entries.slice(offset, offset + paging.pageSize), snapshot.totalResults, paging)
}

async function claimChartBuild(deps: MusicChartDeps, key: MusicChartSnapshotKey) {
  const lanes = deps.dispatchLanesRepo
  if (!lanes) throw chartReadFailed()
  const laneKey = `chart-list:${key.chartId}:${key.scope}`
  const now = Date.now()
  const owner = generateUuidV7(now)
  const lease = await lanes.acquire(
    laneKey,
    owner,
    new Date(now).toISOString(),
    new Date(now + REFRESH_LEASE_MS).toISOString(),
  )
  if (!lease.acquired) return null
  return async () => {
    const released = new Date().toISOString()
    await lanes.release(laneKey, owner, released, released)
  }
}

async function readColdChart(
  deps: MusicChartDeps,
  key: MusicChartSnapshotKey,
  paging: ChartPaging,
  offset: number,
): Promise<ResourcePage<MusicChartItem>> {
  const repo = deps.musicChartSnapshotsRepo
  if (!repo) throw chartReadFailed()
  const release = await claimChartBuild(deps, key)
  if (!release) {
    // Worker's network I/O belongs to its own request. Wait for the holder to publish to D1.
    for (let delay = 125, attempt = 0; attempt < 13; attempt += 1, delay = Math.min(750, delay * 2)) {
      await new Promise((resolve) => setTimeout(resolve, delay))
      const snapshot = await repo.get(key)
      if (snapshot?.refreshedAt != null) return keptPage(snapshot, paging, offset)
      if (snapshot?.lastErrorAt != null && snapshot.nextRefreshAt > Date.now()) throw chartReadFailed()
    }
    throw chartReadFailed()
  }
  try {
    const latest = await repo.get(key)
    if (latest?.refreshedAt != null) return keptPage(latest, paging, offset)
    if (latest?.lastErrorAt != null && latest.nextRefreshAt > Date.now()) throw chartReadFailed()
    const now = Date.now()
    if ((await currentCooldownUntil(deps, now)) !== null) {
      await repo.enqueue(key, generateUuidV7(now), now)
      throw chartReadFailed()
    }
    let page: ResourcePage<MusicChartItem>
    try {
      page = await buildChartSnapshot(deps, key, false)
    } catch (error) {
      await recordBuildFailure(deps, repo, key, latest, error, Date.now(), now)
      throw chartReadFailed()
    }
    const refreshedAt = Date.now()
    await repo.save({
      ...key,
      id: latest?.id ?? generateUuidV7(now),
      entries: page.results,
      totalResults: page.totalResults,
      refreshedAt,
      lastReadAt: now,
      now: refreshedAt,
      nextRefreshAt: refreshedAt + MUSIC_CHART_FRESHNESS_MS[key.chartId],
    })
    return snapshotPage(page.results.slice(offset, offset + paging.pageSize), page.totalResults, paging)
  } finally {
    await release()
  }
}

async function recordBuildFailure(
  deps: MusicChartDeps,
  repo: NonNullable<MusicChartDeps['musicChartSnapshotsRepo']>,
  key: MusicChartSnapshotKey,
  existing: MusicChartSnapshotRecord | null,
  error: unknown,
  failedAt: number,
  lastReadAt?: number,
) {
  const busy = error instanceof MetadataBusyError
  await repo.recordFailure({
    chartId: key.chartId,
    scope: key.scope,
    id: existing?.id ?? generateUuidV7(failedAt),
    failedAt,
    lastReadAt,
    nextRefreshAt:
      failedAt +
      Math.max(failureBackoffMs((existing?.consecutiveFailures ?? 0) + 1), busy ? error.retryAfterSeconds * 1000 : 0),
  })
  if (busy && deps.instanceSettingsRepo)
    await noteMetadataBusy({ instanceSettingsRepo: deps.instanceSettingsRepo }, error, failedAt)
  return busy
}

function deferChartRefresh(deps: MusicChartDeps) {
  deps.defer?.(async () => {
    try {
      await refreshMusicChartSnapshots(deps)
    } catch (error) {
      console.warn(
        JSON.stringify({
          event: 'music-charts.refresh.failed',
          errorClass: error instanceof Error ? error.name : 'UnknownError',
        }),
      )
    }
  })
}

function snapshotPage(
  results: MusicChartItem[],
  totalResults: number,
  { page, pageSize }: { page: number; pageSize: number },
): ResourcePage<MusicChartItem> {
  return { results, page, totalPages: Math.max(1, Math.ceil(totalResults / pageSize)), totalResults }
}

function chartPaging(snapshotScope: string) {
  const [scope, page = '1', pageSize = String(MUSIC_CHART_SNAPSHOT_SIZE)] = snapshotScope.split(':')
  return { scope, paging: { page: Number(page), pageSize: Number(pageSize) } }
}

export async function buildChartSnapshot(deps: MusicChartDeps, key: MusicChartSnapshotKey, matchIds = true) {
  return enrichChart(deps, key, await fetchChartList(deps, key), matchIds)
}

async function fetchChartList(deps: MusicChartDeps, { chartId, scope: snapshotScope }: MusicChartSnapshotKey) {
  const { scope, paging } = chartPaging(snapshotScope)
  switch (chartId) {
    case 'albums-new':
      return read(deps, (charts) => charts.newReleases(paging))
    case 'albums-top':
    case 'songs-top':
    case 'artists-top': {
      const kind = chartId === 'albums-top' ? 'albums' : chartId === 'songs-top' ? 'tracks' : 'artists'
      return read(deps, (charts) => charts.chart({ kind, genreId: Number(scope) || 0, ...paging }))
    }
    case 'albums-country':
    case 'songs-country': {
      const charts = deps.musicCountryCharts
      if (!charts || !(await addonSources(deps, 'applemusic')))
        throw new MusicProviderError('Apple Music cannot be read now.', 503, 'APPLE_MUSIC_UNAVAILABLE')
      return guard('Apple Music', 'APPLE_MUSIC_FAILED', () =>
        charts.chart({
          ...paging,
          country: scope,
          kind: chartId === 'albums-country' ? 'albums' : 'songs',
        }),
      )
    }
    case 'songs-spotify': {
      const charts = deps.spotifyCharts
      if (!charts || !(await addonSources(deps, 'kworb')))
        throw new MusicProviderError('kworb.net cannot be read now.', 503, 'KWORB_UNAVAILABLE')
      return guard('kworb.net', 'KWORB_FAILED', () => charts.chart({ ...paging, country: scope }))
    }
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

async function enrichChart(
  deps: MusicChartDeps,
  key: MusicChartSnapshotKey,
  page: ResourcePage<MusicChartItem>,
  matchIds: boolean,
): Promise<ResourcePage<MusicChartItem>> {
  const limit = enrichmentLimit(key.chartId)
  if (key.chartId === 'songs-spotify')
    return enrichSpotifyChart(deps, chartPaging(key.scope).scope, page, matchIds ? limit : 8, matchIds)
  if (!matchIds) return page
  const resolved = await withPageKeys(deps, page, limit)
  const results = resolved.results
  if (key.chartId !== 'artists-top') return { ...resolved, results }
  const missing = results.flatMap((item) => {
    const mbid = !item.thumbnailUrl ? parseMusicBrainzArtistKey(item.pageKey) : null
    return mbid ? [{ key: item.pageKey, mbid }] : []
  })
  const photos = await findFanartArtistPhotos(deps, missing)
  return { ...resolved, results: results.map((item) => ({ ...item, ...photos.get(item.pageKey) })) }
}

async function enrichSpotifyChart(
  deps: MusicChartDeps,
  country: string,
  page: ResourcePage<MusicChartItem>,
  limit: number,
  matchIds: boolean,
): Promise<ResourcePage<MusicChartItem>> {
  if (!deps.spotifyCharts) return page
  // Spend the enrichment budget on entries that do not already have an image.
  const missing = page.results.filter((item) => !item.thumbnailUrl).slice(0, limit)
  const [matches, deezer, appleMusic] = await Promise.all([
    matchIds ? matchEntries(deps, missing) : [],
    addonSources(deps, 'deezer'),
    addonSources(deps, 'applemusic'),
  ])
  const songs = missing.map((item, index) => ({
    item: withPageKey(item, matches[index]),
    releaseGroup: matches[index]?.musicbrainz?.releaseGroup ?? null,
  }))
  const results = await deps.spotifyCharts
    .covers({ country, songs, withDeezer: Boolean(deezer), withAppleMusic: Boolean(appleMusic) })
    .catch(() => songs.map((song) => song.item))
  const resolved = new Map(results.map((item) => [item.mediaKey, item]))
  return { ...page, results: page.results.map((item) => resolved.get(item.mediaKey) ?? item) }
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
  const answers = await deps.musicIds.match(asked, { onBusy: () => {} }).catch(() => [])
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
  limit: number,
): Promise<ResourcePage<MusicChartItem>> {
  const matches = await matchEntries(deps, page.results.slice(0, limit))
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
