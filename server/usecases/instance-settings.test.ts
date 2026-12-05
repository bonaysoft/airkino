import { decryptConnectorPayload } from '@server/domain/connector-credentials'
import { describe, expect, it } from 'vitest'
import {
  adoptSiteOrigin,
  InvalidInstanceSettingError,
  readSettings,
  resolveRuntime,
  SiteOriginFromEnvironmentError,
  updateInstanceSettings,
} from './instance-settings'
import type { InstanceSettingKey, InstanceSettingsRepo } from './ports'

function memoryRepo(initial: Partial<Record<InstanceSettingKey, string>> = {}) {
  const values = new Map(Object.entries(initial) as Array<[InstanceSettingKey, string]>)
  const repo: InstanceSettingsRepo = {
    async getMany(keys) {
      return Object.fromEntries(keys.filter((key) => values.has(key)).map((key) => [key, values.get(key)]))
    },
    async getOrInsert(key, value) {
      if (!values.has(key)) values.set(key, value)
      return values.get(key) as string
    },
    async set(key, value) {
      values.set(key, value)
    },
    async extendMetadataCooldown() {},
    async delete(keys) {
      for (const key of keys) values.delete(key)
    },
  }
  return { deps: { instanceSettingsRepo: repo }, values }
}

const NOW = 1_700_000_000_000
const INSTANCE_SECRET = 'configured-instance-secret-0123456789abcdef'
const ORDER_A = '00000000-0000-4000-8000-00000000000a'
const ORDER_B = '00000000-0000-4000-8000-00000000000b'

describe('resolveRuntime', () => {
  it('generates an instance secret once and derives an independent secret per purpose [spec: admin/instance-secret]', async () => {
    const store = memoryRepo()
    const first = await resolveRuntime(store.deps, {}, undefined, NOW)
    const generated = store.values.get('secret')
    expect(generated).toMatch(/^[0-9a-f]{64}$/)
    const secrets = [first.authSecret, first.connectorCredentialsSecret, first.downloadResourceRefSecret]
    expect(new Set(secrets).size).toBe(3)
    for (const secret of secrets) {
      expect(secret).toMatch(/^[0-9a-f]{64}$/)
      expect(secret).not.toBe(generated)
    }

    const again = await resolveRuntime(store.deps, {}, undefined, NOW)
    expect(again).toEqual(first)
    expect(store.values.get('secret')).toBe(generated)
  })

  it('derives from AIRKINO_SECRET without storing a secret, and the same secret derives the same keys', async () => {
    const store = memoryRepo()
    const first = await resolveRuntime(store.deps, { instanceSecret: INSTANCE_SECRET }, undefined, NOW)
    expect(store.values.has('secret')).toBe(false)
    const elsewhere = await resolveRuntime(memoryRepo().deps, { instanceSecret: INSTANCE_SECRET }, undefined, NOW)
    expect(elsewhere.connectorCredentialsSecret).toBe(first.connectorCredentialsSecret)
  })

  it('refuses an AIRKINO_SECRET shorter than 32 characters', async () => {
    await expect(resolveRuntime(memoryRepo().deps, { instanceSecret: 'short' }, undefined, NOW)).rejects.toThrow(
      'AIRKINO_SECRET must be at least 32 characters.',
    )
  })

  it('uses defaults until an administrator sets anything', async () => {
    const runtime = await resolveRuntime(memoryRepo().deps, { instanceSecret: INSTANCE_SECRET }, undefined, NOW)
    expect(runtime.settings).toEqual({
      mailFrom: null,
      trakt: null,
      musicAutoTagging: false,
      stremioLiveStreamLimit: 2,
      downloaderOrder: [],
      pauseLimitMinutes: 30,
    })
  })

  it('uses a request origin unsaved until an administrator adopts one, then keeps it [spec: admin/site-origin]', async () => {
    const store = memoryRepo()
    const anonymous = await resolveRuntime(store.deps, {}, 'https://stray.example', NOW)
    expect(anonymous).toMatchObject({ siteOrigin: 'https://stray.example', siteOriginSource: 'request' })
    expect(store.values.has('site_origin')).toBe(false)
    expect(await adoptSiteOrigin(store.deps, 'https://first.example', NOW)).toBe('https://first.example')
    expect(await adoptSiteOrigin(store.deps, 'https://late.example', NOW)).toBe('https://first.example')
    expect(await resolveRuntime(store.deps, {}, 'https://second.example', NOW)).toMatchObject({
      siteOrigin: 'https://first.example',
      siteOriginSource: 'setting',
    })
    expect((await resolveRuntime(store.deps, {}, undefined, NOW)).siteOrigin).toBe('https://first.example')
    const fixed = await resolveRuntime(store.deps, { siteOrigin: 'https://env.example' }, 'https://x.example', NOW)
    expect(fixed).toMatchObject({ siteOrigin: 'https://env.example', siteOriginSource: 'environment' })
  })

  it('leaves the origin unknown without a request, and never saves an unusable request origin', async () => {
    const store = memoryRepo()
    expect((await resolveRuntime(store.deps, {}, undefined, NOW)).siteOrigin).toBeUndefined()
    expect((await resolveRuntime(store.deps, {}, 'http://plain.example', NOW)).siteOrigin).toBeUndefined()
    expect(store.values.has('site_origin')).toBe(false)
    expect((await resolveRuntime(store.deps, {}, 'http://localhost:7171', NOW)).siteOrigin).toBe(
      'http://localhost:7171',
    )
  })
})

describe('updateInstanceSettings', () => {
  async function context(store: ReturnType<typeof memoryRepo>) {
    const runtime = await resolveRuntime(store.deps, { instanceSecret: INSTANCE_SECRET }, undefined, NOW)
    return {
      connectorCredentialsSecret: runtime.connectorCredentialsSecret,
      siteOriginSource: runtime.siteOriginSource,
    }
  }

  it('saves every Admin › Instance setting and keeps the Trakt secret sealed [spec: admin/instance-settings]', async () => {
    const store = memoryRepo()
    const ctx = await context(store)
    await updateInstanceSettings(
      store.deps,
      ctx,
      {
        siteOrigin: ' https://media.example/ ',
        mailFrom: 'no-reply@media.example',
        trakt: { clientId: 'client', clientSecret: 'trakt-secret' },
        musicAutoTagging: true,
        stremioLiveStreamLimit: 4,
        downloaderOrder: [ORDER_B, ORDER_A],
        pauseLimitMinutes: 90,
      },
      NOW,
    )
    const sealed = store.values.get('trakt_client_secret') as string
    expect(sealed).not.toContain('trakt-secret')
    expect(await decryptConnectorPayload(ctx.connectorCredentialsSecret, sealed)).toBe('trakt-secret')
    expect(await readSettings(store.deps, ctx.connectorCredentialsSecret)).toEqual({
      siteOrigin: 'https://media.example',
      settings: {
        mailFrom: 'no-reply@media.example',
        trakt: { clientId: 'client', clientSecret: 'trakt-secret' },
        musicAutoTagging: true,
        stremioLiveStreamLimit: 4,
        downloaderOrder: [ORDER_B, ORDER_A],
        pauseLimitMinutes: 90,
      },
    })

    // A downloader listed twice or not by its id, or a pause limit out of range, is refused before anything is written.
    for (const change of [
      { downloaderOrder: [ORDER_A, ORDER_A] },
      { downloaderOrder: ['node-a'] },
      { pauseLimitMinutes: 0 },
      { pauseLimitMinutes: 1441 },
    ]) {
      await expect(updateInstanceSettings(store.deps, ctx, change, NOW)).rejects.toBeInstanceOf(
        InvalidInstanceSettingError,
      )
    }
    // A stored order that is not a list reads as none.
    store.values.set('downloader_order', '{')
    expect((await readSettings(store.deps, ctx.connectorCredentialsSecret)).settings.downloaderOrder).toEqual([])
    store.values.set('downloader_order', '{"a":1}')
    expect((await readSettings(store.deps, ctx.connectorCredentialsSecret)).settings.downloaderOrder).toEqual([])

    // A new client ID alone keeps the saved secret; null clears the app and the sender.
    await updateInstanceSettings(store.deps, ctx, { trakt: { clientId: 'client-2' } }, NOW)
    expect((await readSettings(store.deps, ctx.connectorCredentialsSecret)).settings.trakt).toEqual({
      clientId: 'client-2',
      clientSecret: 'trakt-secret',
    })
    await updateInstanceSettings(store.deps, ctx, { trakt: null, mailFrom: null }, NOW)
    const cleared = await readSettings(store.deps, ctx.connectorCredentialsSecret)
    expect(cleared.settings).toMatchObject({ trakt: null, mailFrom: null })
  })

  it('treats a Trakt secret sealed under another instance secret as unconfigured', async () => {
    const store = memoryRepo()
    const ctx = await context(store)
    await updateInstanceSettings(store.deps, ctx, { trakt: { clientId: 'client', clientSecret: 'trakt-secret' } }, NOW)
    const other = await resolveRuntime(
      store.deps,
      { instanceSecret: 'another-instance-secret-0123456789abcdef' },
      undefined,
      NOW,
    )
    expect(other.settings.trakt).toBeNull()
  })

  it('refuses invalid values without saving any part of the change', async () => {
    const store = memoryRepo()
    const ctx = await context(store)
    for (const change of [
      { siteOrigin: 'http://media.example' },
      { siteOrigin: 'https://media.example/app' },
      { mailFrom: 'Airkino' },
      { trakt: { clientId: 'client' } },
      { stremioLiveStreamLimit: 0 },
      { musicAutoTagging: true, stremioLiveStreamLimit: 21 },
    ]) {
      await expect(updateInstanceSettings(store.deps, ctx, change, NOW)).rejects.toBeInstanceOf(
        InvalidInstanceSettingError,
      )
    }
    expect(store.values.has('music_auto_tagging')).toBe(false)
  })

  it('refuses to change a site origin PUBLIC_APP_ORIGIN sets', async () => {
    const store = memoryRepo()
    await expect(
      updateInstanceSettings(
        store.deps,
        { connectorCredentialsSecret: 'x'.repeat(32), siteOriginSource: 'environment' },
        { siteOrigin: 'https://media.example' },
        NOW,
      ),
    ).rejects.toBeInstanceOf(SiteOriginFromEnvironmentError)
  })
})
