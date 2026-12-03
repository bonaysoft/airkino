import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { addonSources, isOn, LISTENBRAINZ_DIRECT_API_BASE, servedByAirMeta, toAddon } from './metadata-addon-state'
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

  it('keeps an add-on AirMeta alone serves off and unavailable while AirMeta does not serve it', () => {
    expect(isOn('deezer', record('deezer', true), false)).toBe(false)
    expect(toAddon('deezer', undefined, false)).toMatchObject({ enabled: false, available: false, takesKey: false })
    expect(toAddon('deezer', undefined, true)).toMatchObject({ enabled: true, available: true })
    expect(isOn('deezer', record('deezer', false), true)).toBe(false)
    expect(isOn('bangumi', undefined, false)).toBe(false)
  })

  it('reads a turned-on add-on through AirMeta, and nothing once it is turned off', async () => {
    await expect(addonSources(depsWith(['wikidata', 'wikipedia']), 'wikipedia')).resolves.toEqual({
      wikidata: 'https://airmeta.test/v1/wikidata',
      wikipedia: 'https://airmeta.test/v1/wikipedia',
    })
    await expect(addonSources(depsWith(['tvmaze'], [record('tvmaze', false)]), 'tvmaze')).resolves.toBeNull()
    await expect(
      addonSources(depsWith(['tvmaze'], [record('tvmaze', false)]), 'tvmaze', { evenWhenOff: true }),
    ).resolves.toEqual({ tvmaze: 'https://airmeta.test/v1/tvmaze' })
    await expect(addonSources(depsWith([]), 'anizip')).resolves.toBeNull()
  })

  it("reads ListenBrainz's public API when AirMeta does not serve it, until it is turned off", async () => {
    await expect(addonSources(depsWith(null), 'listenbrainz')).resolves.toEqual({
      listenbrainz: LISTENBRAINZ_DIRECT_API_BASE,
    })
    await expect(addonSources(depsWith(null, [record('listenbrainz', false)]), 'listenbrainz')).resolves.toBeNull()
  })

  it('reads nothing while the administrator’s choices cannot be read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const deps = {
      metadataCloud: { providers: async () => ['deezer'], baseUrl: () => 'https://airmeta.test/v1/deezer' },
      metadataSettingsRepo: { listAddons: async () => Promise.reject(new Error('d1 down')) },
    } as never
    await expect(addonSources(deps, 'deezer')).resolves.toBeNull()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Deezer'))
    warn.mockRestore()
  })
})
