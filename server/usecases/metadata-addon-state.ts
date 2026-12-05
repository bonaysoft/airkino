import { METADATA_ADDON_IDS, type MediaSourceKind, type MetadataAddon, type MetadataAddonId } from '@shared/types'
import type { Deps } from './deps'
import type { AddonTarget, BangumiTarget, MetadataAddonRecord, MetadataProviderId, MetadataReadOptions } from './ports'

/**
 * Where on Admin › Metadata › Sources each provider Airkino reads is shown and set up: a primary
 * source or an add-on. A provider with no entry here cannot be added to `MetadataProviderId`, so
 * Airkino never reads a source the administrator cannot see and turn off.
 */
export const METADATA_PROVIDER_SOURCES: Record<MetadataProviderId, MediaSourceKind | MetadataAddonId> = {
  tmdb: 'tmdb',
  musicbrainz: 'musicbrainz',
  // Covers keyed by MusicBrainz ids, set up with MusicBrainz.
  coverartarchive: 'musicbrainz',
  openlibrary: 'openlibrary',
  omdb: 'omdb',
  fanart: 'fanart',
  mdblist: 'mdblist',
  listenbrainz: 'listenbrainz',
  deezer: 'deezer',
  applemusic: 'applemusic',
  kworb: 'kworb',
  // Wikidata only names the Wikipedia article.
  wikidata: 'wikipedia',
  wikipedia: 'wikipedia',
  tvmaze: 'tvmaze',
  anizip: 'anizip',
  bangumi: 'bangumi',
  qidian: 'qidian',
  jjwxc: 'jjwxc',
  doubanbook: 'doubanbook',
  googlebooks: 'googlebooks',
}

/**
 * How an add-on is read: `key` with the administrator's API key or through AirMeta, `public` from
 * its public API (through AirMeta when AirMeta serves it), `airmeta` only through AirMeta.
 * `optional-key` uses the same targets as `key` with no switch.
 */
type AddonAccess = 'key' | 'optional-key' | 'public' | 'airmeta'

const ADDON_ACCESS: Record<MetadataAddonId, AddonAccess> = {
  omdb: 'key',
  fanart: 'optional-key',
  mdblist: 'key',
  bangumi: 'public',
  listenbrainz: 'public',
  deezer: 'airmeta',
  applemusic: 'airmeta',
  kworb: 'airmeta',
  wikipedia: 'airmeta',
  tvmaze: 'airmeta',
  anizip: 'airmeta',
  qidian: 'airmeta',
  jjwxc: 'airmeta',
  daosearch: 'key',
  doubanbook: 'airmeta',
  googlebooks: 'public',
}

export const ADDON_NAMES: Record<MetadataAddonId, string> = {
  omdb: 'OMDb',
  fanart: 'fanart.tv',
  mdblist: 'MDBList',
  bangumi: 'Bangumi',
  deezer: 'Deezer',
  applemusic: 'Apple Music',
  kworb: 'kworb.net',
  listenbrainz: 'ListenBrainz',
  wikipedia: 'Wikipedia',
  tvmaze: 'TVmaze',
  anizip: 'ani.zip',
  qidian: 'Qidian',
  jjwxc: 'JJWXC',
  daosearch: 'DaoSearch',
  doubanbook: 'Douban Book',
  googlebooks: 'Google Books',
}

/** Add-ons that change the catalogue or its presentation wait for explicit opt-in. */
const OFF_UNTIL_TURNED_ON: ReadonlySet<MetadataAddonId> = new Set(['bangumi', 'daosearch'])

/**
 * The add-ons that need no credentials but keep a switch because they change what titles show:
 * Bangumi's names, and Douban Book's and Google Books' titles, scores and descriptions on books.
 */
const SWITCHABLE_WITHOUT_KEY: ReadonlySet<MetadataAddonId> = new Set(['bangumi', 'doubanbook', 'googlebooks'])

/**
 * Whether the administrator can turn the add-on off. One that needs no credentials is always on
 * while it can be read, unless it changes what titles show.
 */
export function isSwitchable(id: MetadataAddonId): boolean {
  return ADDON_ACCESS[id] === 'key' || SWITCHABLE_WITHOUT_KEY.has(id)
}

export const LISTENBRAINZ_DIRECT_API_BASE = 'https://api.listenbrainz.org/1'
export const GOOGLE_BOOKS_DIRECT_API_BASE = 'https://www.googleapis.com/books/v1'
const BANGUMI_DIRECT_API_BASE = 'https://api.bgm.tv'

/** The public APIs of the add-ons that read one directly when AirMeta does not serve them. */
const PUBLIC_ADDON_BASE: Partial<Record<MetadataAddonId, string>> = {
  listenbrainz: LISTENBRAINZ_DIRECT_API_BASE,
  googlebooks: GOOGLE_BOOKS_DIRECT_API_BASE,
}

export type KeyedAddonId = 'omdb' | 'fanart' | 'mdblist'
export const KEYED_ADDON_IDS: readonly KeyedAddonId[] = ['omdb', 'fanart', 'mdblist']

/** Each keyed add-on's own API, read with the administrator's key. */
const DIRECT_ADDON_BASE: Record<KeyedAddonId, string> = {
  omdb: 'https://www.omdbapi.com',
  fanart: 'https://webservice.fanart.tv/v3',
  mdblist: 'https://api.mdblist.com',
}

/** What reading the add-ons' state needs. */
type AddonDeps = Partial<Pick<Deps, 'metadataCloud' | 'metadataSettingsRepo' | 'novelCatalogue'>>

const addonProviders = (id: MetadataAddonId) =>
  (Object.keys(METADATA_PROVIDER_SOURCES) as MetadataProviderId[]).filter(
    (provider) => METADATA_PROVIDER_SOURCES[provider] === id,
  )

export async function addonRecords(deps: AddonDeps): Promise<Map<MetadataAddonId, MetadataAddonRecord>> {
  const records = (await deps.metadataSettingsRepo?.listAddons()) ?? []
  return new Map(records.map((record) => [record.id, record]))
}

/** The add-ons AirMeta serves: it lists every provider the add-on reads. */
export async function servedByAirMeta(deps: AddonDeps): Promise<Set<MetadataAddonId>> {
  const [providers, managedCatalogue] = await Promise.all([
    deps.metadataCloud?.providers(),
    deps.novelCatalogue?.managed(),
  ])
  const listed = new Set<MetadataProviderId>(providers ?? [])
  const served = new Set(
    METADATA_ADDON_IDS.filter((id) => {
      const providers = addonProviders(id)
      return providers.length > 0 && providers.every((provider) => listed.has(provider))
    }),
  )
  if (managedCatalogue) served.add('daosearch')
  return served
}

export function needsOwnKey(id: MetadataAddonId, served: boolean): boolean {
  return ADDON_ACCESS[id] === 'key' && !served
}

/** Whether the add-on has a route to its upstream. Key-required add-ons prompt for a missing key. */
function isAvailable(id: MetadataAddonId, served: boolean, apiKey?: string | null): boolean {
  const access = ADDON_ACCESS[id]
  if (access === 'optional-key') return served || Boolean(apiKey)
  return access !== 'airmeta' || served
}

/**
 * On while it can be read when it has no switch; otherwise the administrator's choice once made,
 * and before that on while it can be read without a key.
 */
export function isOn(id: MetadataAddonId, record: MetadataAddonRecord | undefined, served: boolean): boolean {
  if (!isAvailable(id, served, record?.apiKey)) return false
  if (!isSwitchable(id)) return true
  if (record) return record.enabled
  return !OFF_UNTIL_TURNED_ON.has(id) && !needsOwnKey(id, served)
}

export function toAddon(id: MetadataAddonId, record: MetadataAddonRecord | undefined, served: boolean): MetadataAddon {
  return {
    id,
    enabled: isOn(id, record, served),
    takesKey: ADDON_ACCESS[id] === 'key' || ADDON_ACCESS[id] === 'optional-key',
    switchable: isSwitchable(id),
    requiresKey: needsOwnKey(id, served),
    available: isAvailable(id, served, record?.apiKey),
    servedByAirMeta: served,
    keyHint: record?.apiKey ? record.apiKey.slice(-4) : null,
    updatedAt: record?.updatedAt ?? null,
  }
}

/** The administrator's key reads the provider itself; without one, AirMeta when it serves the add-on. */
export function addonTarget(
  deps: AddonDeps,
  id: KeyedAddonId,
  apiKey: string | null,
  served: boolean,
): AddonTarget | null {
  if (apiKey) return { baseUrl: DIRECT_ADDON_BASE[id], apiKey }
  const baseUrl = served ? deps.metadataCloud?.baseUrl(id) : undefined
  return baseUrl ? { baseUrl, apiKey: null } : null
}

/** Where each turned-on keyed add-on reads; one with neither a key nor AirMeta counts as off. */
export async function enabledAddons(
  deps: AddonDeps,
): Promise<{ targets: Partial<Record<KeyedAddonId, AddonTarget>>; bangumi: BangumiTarget | null }> {
  const [records, served] = await Promise.all([addonRecords(deps), servedByAirMeta(deps)])
  const targets: Partial<Record<KeyedAddonId, AddonTarget>> = {}
  for (const id of KEYED_ADDON_IDS) {
    const record = records.get(id)
    if (!isOn(id, record, served.has(id))) continue
    const target = addonTarget(deps, id, record?.apiKey ?? null, served.has(id))
    if (target) targets[id] = target
  }
  const bangumiServed = served.has('bangumi')
  return {
    targets,
    bangumi: isOn('bangumi', records.get('bangumi'), bangumiServed) ? bangumiTarget(deps, bangumiServed) : null,
  }
}

/** Bangumi through AirMeta when AirMeta serves it, otherwise its public API; the switch is not consulted. */
export async function bangumiSource(deps: AddonDeps): Promise<BangumiTarget> {
  return bangumiTarget(deps, (await servedByAirMeta(deps)).has('bangumi'))
}

function bangumiTarget(deps: AddonDeps, served: boolean): BangumiTarget {
  const baseUrl = served ? deps.metadataCloud?.baseUrl('bangumi') : undefined
  return baseUrl ? { baseUrl, viaAirMeta: true } : { baseUrl: BANGUMI_DIRECT_API_BASE, viaAirMeta: false }
}

export type KeylessAddonId = Exclude<MetadataAddonId, KeyedAddonId | 'bangumi' | 'daosearch'>

/**
 * Where a keyless add-on's providers are read: AirMeta's mirror of each, or the public API of one
 * that has it. Null while it cannot be read, or while the administrator has turned off one that has
 * a switch (unless `evenIfOff`, for its sample on the Sources tab). The settings are read only for
 * those, so the rest are read even while D1 cannot answer.
 */
export async function addonSources(
  deps: AddonDeps,
  id: KeylessAddonId,
  options: MetadataReadOptions & { evenIfOff?: boolean } = {},
): Promise<Partial<Record<MetadataProviderId, string>> | null> {
  const [listed, records] = await Promise.all([
    deps.metadataCloud
      ?.providers(options)
      .then((providers) => addonProviders(id).every((provider) => providers.includes(provider))),
    isSwitchable(id) && !options.evenIfOff ? addonRecords(deps) : null,
  ])
  const airmeta = listed === true
  if (records ? !isOn(id, records.get(id), airmeta) : !isAvailable(id, airmeta)) return null
  const sources: Partial<Record<MetadataProviderId, string>> = {}
  for (const provider of addonProviders(id)) {
    const baseUrl = airmeta ? deps.metadataCloud?.baseUrl(provider) : PUBLIC_ADDON_BASE[id]
    if (!baseUrl) return null
    sources[provider] = baseUrl
  }
  return sources
}
