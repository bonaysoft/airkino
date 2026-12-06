import { decryptConnectorPayload } from '@server/domain/connector-credentials'
import type { SiteSettingKey } from '@shared/settings'
import { describe, expect, it } from 'vitest'
import { createMemorySiteSettingsRepo } from '../testing'
import {
  adoptSiteOrigin,
  InvalidInstanceSettingError,
  readSettings,
  resolveRuntime,
  SiteOriginFromEnvironmentError,
  updateInstanceSettings,
} from './runtime'
import { createSecretSealer } from './secret-sealer'
import { createSiteSettings } from './site-settings'

/** The rows in memory, sealed with the credentials secret `resolveRuntime` derives. */
function memoryRepo() {
  const siteSettingsRepo = createMemorySiteSettingsRepo()
  let credentialsSecret = ''
  const siteSettings = createSiteSettings(
    siteSettingsRepo,
    createSecretSealer(() => credentialsSecret),
  )
  return {
    deps: { siteSettingsRepo, siteSettings },
    sealWith(secret: string) {
      credentialsSecret = secret
    },
    plain: (key: SiteSettingKey) => siteSettingsRepo.rows.get(key)?.value ?? undefined,
    row: (key: SiteSettingKey) => siteSettingsRepo.rows.get(key),
    has: (key: SiteSettingKey) => siteSettingsRepo.rows.has(key),
  }
}

const NOW = 1_700_000_000_000
const INSTANCE_SECRET = 'configured-instance-secret-0123456789abcdef'
const ORDER_A = '00000000-0000-4000-8000-00000000000a'
const ORDER_B = '00000000-0000-4000-8000-00000000000b'

describe('resolveRuntime', () => {
  it('generates an instance secret once and derives an independent secret per purpose [spec: admin/instance-secret]', async () => {
    const store = memoryRepo()
    const first = await resolveRuntime(store.deps, {}, undefined, NOW)
    const generated = JSON.parse(store.plain('instance_secret') ?? 'null')
    expect(generated).toMatch(/^[0-9a-f]{64}$/)
    const secrets = [first.authSecret, first.connectorCredentialsSecret, first.downloadResourceRefSecret]
    expect(new Set(secrets).size).toBe(3)
    for (const secret of secrets) {
      expect(secret).toMatch(/^[0-9a-f]{64}$/)
      expect(secret).not.toBe(generated)
    }

    const again = await resolveRuntime(store.deps, {}, undefined, NOW)
    expect(again).toEqual(first)
    expect(JSON.parse(store.plain('instance_secret') ?? 'null')).toBe(generated)
  })

  it('derives from AIRKINO_SECRET without storing a secret, and the same secret derives the same keys', async () => {
    const store = memoryRepo()
    const first = await resolveRuntime(store.deps, { instanceSecret: INSTANCE_SECRET }, undefined, NOW)
    expect(store.has('instance_secret')).toBe(false)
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
    expect(store.has('site_origin')).toBe(false)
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
    expect(store.has('site_origin')).toBe(false)
    expect((await resolveRuntime(store.deps, {}, 'http://localhost:7171', NOW)).siteOrigin).toBe(
      'http://localhost:7171',
    )
  })
})

describe('updateInstanceSettings', () => {
  async function context(store: ReturnType<typeof memoryRepo>) {
    const runtime = await resolveRuntime(store.deps, { instanceSecret: INSTANCE_SECRET }, undefined, NOW)
    store.sealWith(runtime.connectorCredentialsSecret)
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
    const trakt = store.row('trakt_app')
    expect(trakt?.value).toBeNull()
    const sealed = trakt?.valueEncrypted as string
    expect(sealed).not.toContain('trakt-secret')
    expect(await decryptConnectorPayload(ctx.connectorCredentialsSecret, sealed)).toEqual({
      clientId: 'client',
      clientSecret: 'trakt-secret',
    })
    expect(await readSettings(store.deps)).toEqual({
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
    // The store refuses a value that is not its key's type, so a stored order is always a list.
    await expect(
      store.deps.siteSettings.set('downloader_order', { a: 1 } as unknown as string[], NOW),
    ).rejects.toThrow()
    expect((await readSettings(store.deps)).settings.downloaderOrder).toEqual([ORDER_B, ORDER_A])

    // A new client ID alone keeps the saved secret; null clears the app and the sender.
    await updateInstanceSettings(store.deps, ctx, { trakt: { clientId: 'client-2' } }, NOW)
    expect((await readSettings(store.deps)).settings.trakt).toEqual({
      clientId: 'client-2',
      clientSecret: 'trakt-secret',
    })
    await updateInstanceSettings(store.deps, ctx, { trakt: null, mailFrom: null }, NOW)
    const cleared = await readSettings(store.deps)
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
    expect(store.has('music_auto_tagging')).toBe(false)
  })

  it('refuses to change a site origin PUBLIC_APP_ORIGIN sets', async () => {
    const store = memoryRepo()
    await expect(
      updateInstanceSettings(
        store.deps,
        { siteOriginSource: 'environment' },
        { siteOrigin: 'https://media.example' },
        NOW,
      ),
    ).rejects.toBeInstanceOf(SiteOriginFromEnvironmentError)
  })
})
