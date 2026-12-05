import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { addonSources, GOOGLE_BOOKS_DIRECT_API_BASE, isOn, servedByAirMeta, toAddon } from './metadata-addon-state'
import type { MetadataAddonRecord } from './ports'

const SERVER = join(import.meta.dirname, '..')

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : []
  })
}

function depsWith(listed: string[] | null, records: MetadataAddonRecord[] = []) {
  return {
    metadataCloud: listed
      ? {
          baseUrl: (provider: string) => `https://airmeta.test/v1/${provider}`,
          providers: async () => listed,
          batch: async () => [],
        }
      : undefined,
    metadataSettingsRepo: { listAddons: async () => records },
  } as never
}

const record = (id: MetadataAddonRecord['id'], enabled: boolean): MetadataAddonRecord => ({
  id,
  enabled,
  apiKey: null,
  updatedAt: '2026-12-01T00:00:00.000Z',
})

describe('outside sources are seen on Admin › Metadata › Sources before they are read', () => {
  it('reads where AirMeta serves each provider only through the add-on state [spec: admin/metadata-source-before-use]', () => {
    // Every other use case asks `addonSources` / `enabledAddons`, which honour the administrator's
    // switch; reading AirMeta's providers directly would skip it.
    const allowed = new Set(['usecases/metadata-addon-state.ts', 'usecases/media-sources.ts'])
    const offenders = [...sourceFiles(join(SERVER, 'usecases')), ...sourceFiles(join(SERVER, 'http'))]
      .map((path) => relative(SERVER, path))
      .filter((path) => !allowed.has(path))
      .filter((path) => /metadataCloud\??\.(baseUrl|providers|batch)\(/.test(readFileSync(join(SERVER, path), 'utf8')))
    expect(offenders).toEqual([])
  })
})

describe('add-on state', () => {
  it('counts an add-on as served only when AirMeta lists every provider it reads', async () => {
    const served = await servedByAirMeta(depsWith(['wikipedia', 'deezer']))
    expect(served.has('deezer')).toBe(true)
    expect(served.has('wikipedia')).toBe(false)
    expect(await servedByAirMeta(depsWith(null))).toEqual(new Set())
  })

  it('keeps a source that needs no credentials on while it can be read, with no switch, and the rest switchable', () => {
    expect(toAddon('deezer', undefined, true)).toMatchObject({ enabled: true, available: true, switchable: false })
    // A choice stored before the switch went away does not turn it off.
    expect(isOn('deezer', record('deezer', false), true)).toBe(true)
    expect(toAddon('deezer', undefined, false)).toMatchObject({ enabled: false, available: false })
    expect(toAddon('listenbrainz', undefined, false)).toMatchObject({ enabled: false, switchable: false })
    expect(toAddon('fanart', record('fanart', false), true)).toMatchObject({ enabled: true, switchable: false })
    expect(toAddon('bangumi', undefined, false)).toMatchObject({ enabled: false, switchable: true })
  })

  it('reads a source that needs no credentials through AirMeta while AirMeta serves it', async () => {
    await expect(addonSources(depsWith(['wikidata', 'wikipedia']), 'wikipedia')).resolves.toEqual({
      wikidata: 'https://airmeta.test/v1/wikidata',
      wikipedia: 'https://airmeta.test/v1/wikipedia',
    })
    await expect(addonSources(depsWith(['tvmaze'], [record('tvmaze', false)]), 'tvmaze')).resolves.toEqual({
      tvmaze: 'https://airmeta.test/v1/tvmaze',
    })
    await expect(addonSources(depsWith([]), 'anizip')).resolves.toBeNull()
  })

  it('keeps a switch on Douban Book and Google Books, on until turned off, and stops reading one turned off', async () => {
    expect(toAddon('doubanbook', undefined, true)).toMatchObject({ enabled: true, switchable: true, takesKey: false })
    expect(toAddon('doubanbook', undefined, false)).toMatchObject({ enabled: false, available: false })
    expect(toAddon('googlebooks', undefined, false)).toMatchObject({ enabled: true, switchable: true })
    await expect(addonSources(depsWith(['doubanbook']), 'doubanbook')).resolves.toEqual({
      doubanbook: 'https://airmeta.test/v1/doubanbook',
    })
    await expect(
      addonSources(depsWith(['doubanbook'], [record('doubanbook', false)]), 'doubanbook'),
    ).resolves.toBeNull()
    await expect(
      addonSources(depsWith(['doubanbook'], [record('doubanbook', false)]), 'doubanbook', { evenIfOff: true }),
    ).resolves.toEqual({ doubanbook: 'https://airmeta.test/v1/doubanbook' })
    await expect(addonSources(depsWith(null), 'googlebooks')).resolves.toEqual({
      googlebooks: GOOGLE_BOOKS_DIRECT_API_BASE,
    })
    await expect(addonSources(depsWith(null, [record('googlebooks', false)]), 'googlebooks')).resolves.toBeNull()
  })

  it('requires AirMeta for ListenBrainz charts [spec: music/charts-through-airmeta]', async () => {
    await expect(addonSources(depsWith(null), 'listenbrainz')).resolves.toBeNull()
    await expect(addonSources(depsWith(['listenbrainz']), 'listenbrainz')).resolves.toEqual({
      listenbrainz: 'https://airmeta.test/v1/listenbrainz',
    })
  })

  it('reads a source without a switch even while the stored settings cannot be read', async () => {
    const deps = {
      metadataCloud: { providers: async () => ['deezer'], baseUrl: () => 'https://airmeta.test/v1/deezer' },
      metadataSettingsRepo: { listAddons: async () => Promise.reject(new Error('d1 down')) },
    } as never
    await expect(addonSources(deps, 'deezer')).resolves.toEqual({ deezer: 'https://airmeta.test/v1/deezer' })
  })
})
