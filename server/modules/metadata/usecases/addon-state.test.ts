import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { MetadataAddonRecord } from '../ports'
import { addonSources, isOn, servedByAirMeta, toAddon } from './addon-state'

const SERVER = join(import.meta.dirname, '../../..')

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : []
  })
}

function useCasesAndRoutes(): string[] {
  const modules = readdirSync(join(SERVER, 'modules'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => [join(SERVER, 'modules', entry.name, 'usecases'), join(SERVER, 'modules', entry.name, 'http')])
  return [join(SERVER, 'usecases'), join(SERVER, 'http'), ...modules].filter(existsSync).flatMap(sourceFiles)
}

function depsWith(listed: string[] | null, records: MetadataAddonRecord[] = []) {
  return {
    metadataCloud: listed
      ? {
          baseUrl: (provider: string) => `https://airmeta.test/api/mirrors/${provider}`,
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
  it('reads where AirMeta serves each provider only through the add-on state [spec: metadata/source-listed-before-use, metadata/keyed-source-on-with-key, metadata/title-changing-source-starts-off]', () => {
    const allowed = new Set(['modules/metadata/usecases/addon-state.ts', 'modules/metadata/usecases/sources.ts'])
    const files = useCasesAndRoutes()
    expect(files.length).toBeGreaterThan(100)
    const offenders = files
      .map((path) => relative(SERVER, path))
      .filter((path) => !allowed.has(path))
      .filter((path) => /metadataCloud\??\.(baseUrl|providers|batch)\(/.test(readFileSync(join(SERVER, path), 'utf8')))
    expect(offenders).toEqual([])
  })
})

describe('add-on state', () => {
  it('counts an add-on as served only when AirMeta lists every provider it reads', async () => {
    const served = await servedByAirMeta(depsWith(['tvmaze']))
    expect(served.has('tvmaze')).toBe(true)
    expect(served.has('anizip')).toBe(false)
    expect(served.has('airmeta')).toBe(true)
    expect(await servedByAirMeta(depsWith(null))).toEqual(new Set())
  })

  it('keeps a source that needs no credentials on while it can be read, with no switch, and the rest switchable', () => {
    expect(toAddon('airmeta', undefined, true)).toMatchObject({ enabled: true, available: true, switchable: false })
    expect(isOn('airmeta', record('airmeta', false), true)).toBe(true)
    expect(toAddon('airmeta', undefined, false)).toMatchObject({ enabled: false, available: false })
    expect(toAddon('fanart', record('fanart', false), true)).toMatchObject({ enabled: true, switchable: false })
    expect(toAddon('bangumi', undefined, false)).toMatchObject({ enabled: false, switchable: true })
  })

  it('reads a source that needs no credentials through AirMeta while AirMeta serves it', async () => {
    await expect(addonSources(depsWith(['tvmaze'], [record('tvmaze', false)]), 'tvmaze')).resolves.toEqual({
      tvmaze: 'https://airmeta.test/api/mirrors/tvmaze',
    })
    await expect(addonSources(depsWith([]), 'anizip')).resolves.toBeNull()
  })

  it('keeps a switch on Douban Book, on until turned off, and stops reading one turned off', async () => {
    expect(toAddon('doubanbook', undefined, true)).toMatchObject({ enabled: true, switchable: true, takesKey: false })
    expect(toAddon('doubanbook', undefined, false)).toMatchObject({ enabled: false, available: false })
    await expect(addonSources(depsWith(['doubanbook']), 'doubanbook')).resolves.toEqual({
      doubanbook: 'https://airmeta.test/api/mirrors/doubanbook',
    })
    await expect(
      addonSources(depsWith(['doubanbook'], [record('doubanbook', false)]), 'doubanbook'),
    ).resolves.toBeNull()
    await expect(
      addonSources(depsWith(['doubanbook'], [record('doubanbook', false)]), 'doubanbook', { evenIfOff: true }),
    ).resolves.toEqual({ doubanbook: 'https://airmeta.test/api/mirrors/doubanbook' })
  })

  it('reads a source without a switch even while the stored settings cannot be read', async () => {
    const deps = {
      metadataCloud: { providers: async () => ['tvmaze'], baseUrl: () => 'https://airmeta.test/api/mirrors/tvmaze' },
      metadataSettingsRepo: { listAddons: async () => Promise.reject(new Error('d1 down')) },
    } as never
    await expect(addonSources(deps, 'tvmaze')).resolves.toEqual({ tvmaze: 'https://airmeta.test/api/mirrors/tvmaze' })
  })
})
