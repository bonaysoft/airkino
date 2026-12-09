import { env } from 'cloudflare:test'
import { createDb } from '@server/db/client'
import { createFailureStreaks } from '@server/db/failure-streaks'
import { indexers } from '@server/db/schema'
import { createMetadataSourcesRepos } from '@server/modules/metadata/wiring'
import { createSecretSealer } from '@server/modules/platform/usecases/secret-sealer'
import { describe, expect, it } from 'vitest'

const SECRET = 'metadata-sources-test-secret-0123456789abcdef'
const repos = () =>
  createMetadataSourcesRepos(
    createDb(env),
    createSecretSealer(() => SECRET),
  )
const stored = (provider: string) =>
  env.DB.prepare('SELECT * FROM metadata_sources WHERE provider = ? ORDER BY created_at, id')
    .bind(provider)
    .all<Record<string, unknown>>()
    .then((result) => result.results)

describe('metadata_sources in D1', () => {
  it('keeps a primary source with its key sealed, guards edits by its version, and deletes to a tombstone', async () => {
    const { mediaSourcesRepo } = repos()
    const created = await mediaSourcesRepo.create({
      kind: 'tmdb',
      description: 'Mine',
      credentials: { apiKey: 'tmdb-key-in-the-clear' },
      options: { connection: 'direct', language: 'zh-CN' },
      enabled: true,
    })
    expect(created).toMatchObject({
      kind: 'tmdb',
      credentials: { apiKey: 'tmdb-key-in-the-clear' },
      options: { connection: 'direct', language: 'zh-CN' },
      healthStatus: 'unknown',
    })
    const [row] = await stored('tmdb')
    expect(row).toMatchObject({ role: 'primary', connection: 'direct', options: '{"language":"zh-CN"}' })
    expect(row?.credentials_encrypted).toMatch(/^v1\./u)
    expect(String(row?.credentials_encrypted)).not.toContain('tmdb-key-in-the-clear')
    expect(await mediaSourcesRepo.findEnabled('tmdb')).toMatchObject({ id: created.id })

    const proxied = { kind: 'tmdb' as const, credentials: {}, options: { connection: 'proxy' }, enabled: true }
    const updated = await mediaSourcesRepo.update(created.id, proxied, created.updatedAt)
    expect(updated).toMatchObject({ credentials: {}, options: { connection: 'proxy' } })
    expect(await mediaSourcesRepo.update(created.id, proxied, created.updatedAt)).toBeNull()
    expect(await mediaSourcesRepo.delete(created.id, created.updatedAt)).toBe(false)

    expect(await mediaSourcesRepo.delete(created.id, updated?.updatedAt as string)).toBe(true)
    expect(await mediaSourcesRepo.get(created.id)).toBeNull()
    expect(await mediaSourcesRepo.list()).toEqual([])
    expect((await stored('tmdb'))[0]?.deleted_at).toEqual(expect.any(Number))
  })

  it('keeps one row per add-on, its key sealed, and replaces it in place', async () => {
    const { metadataSettingsRepo } = repos()
    await metadataSettingsRepo.saveAddon('omdb', { enabled: true, apiKey: 'omdb-key-in-the-clear' })
    await metadataSettingsRepo.saveAddon('bangumi', { enabled: true, apiKey: null })
    const saved = await metadataSettingsRepo.saveAddon('omdb', { enabled: false, apiKey: 'omdb-second-key' })
    expect(saved).toMatchObject({ id: 'omdb', enabled: false, apiKey: 'omdb-second-key' })
    const addons = await metadataSettingsRepo.listAddons()
    expect(
      addons.map(({ id, enabled, apiKey }) => ({ id, enabled, apiKey })).sort((a, b) => a.id.localeCompare(b.id)),
    ).toEqual([
      { id: 'bangumi', enabled: true, apiKey: null },
      { id: 'omdb', enabled: false, apiKey: 'omdb-second-key' },
    ])
    const rows = await stored('omdb')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ role: 'addon', connection: null })
    expect(String(rows[0]?.credentials_encrypted)).not.toContain('omdb-second-key')
    await expect(metadataSettingsRepo.saveAddon('airmeta', { enabled: true, apiKey: null })).rejects.toThrow()
  })

  it("keeps a subtitle site's account sealed and how its last call went", async () => {
    const { subtitleSettingsRepo } = repos()
    const credentials = { apiKey: 'os-key', username: 'me', password: 'plain-text-password' }
    await subtitleSettingsRepo.saveSource({
      id: 'opensubtitles',
      enabled: true,
      credentials,
      status: null,
      message: null,
      resetAt: null,
    })
    const [row] = await stored('opensubtitles')
    expect(row).toMatchObject({ role: 'subtitles', options: '{"username":"me"}', health_status: 'unknown' })
    expect(String(row?.credentials_encrypted)).not.toContain('plain-text-password')

    const resetAt = '2026-12-02T00:00:00.000Z'
    await subtitleSettingsRepo.setSourceStatus('opensubtitles', { status: 'quota', message: 'used up', resetAt })
    expect(await subtitleSettingsRepo.listSources()).toEqual([
      { id: 'opensubtitles', enabled: true, credentials, status: 'quota', message: 'used up', resetAt },
    ])
    await subtitleSettingsRepo.saveSource({
      id: 'opensubtitles',
      enabled: false,
      credentials: null,
      status: null,
      message: null,
      resetAt: null,
    })
    expect(await subtitleSettingsRepo.listSources()).toEqual([
      { id: 'opensubtitles', enabled: false, credentials: null, status: null, message: null, resetAt: null },
    ])
    expect(await stored('opensubtitles')).toHaveLength(1)
  })
})

describe('failure streaks in D1', () => {
  it('counts failed checks on the row, and a pass clears the run and its alert', async () => {
    const at = Date.parse('2026-12-01T00:00:00.000Z')
    await env.DB.prepare(
      `INSERT INTO indexers (id, description, kind, endpoint, credentials_encrypted, options_json, is_enabled, health_status, created_at, updated_at)
       VALUES ('streak-indexer', 'Indexer', 'prowlarr', 'https://prowlarr.test', '{}', '{}', 1, 'unknown', ?, ?)`,
    )
      .bind(at, at)
      .run()
    const streaks = createFailureStreaks(createDb(env), indexers)
    expect(await streaks.recordHealthCheck('streak-indexer', false)).toEqual({ failures: 1, alerted: false })
    expect(await streaks.recordHealthCheck('streak-indexer', false)).toEqual({ failures: 2, alerted: false })
    await streaks.markFailureAlerted('streak-indexer')
    expect(await streaks.recordHealthCheck('streak-indexer', false)).toEqual({ failures: 3, alerted: true })
    expect(await streaks.recordHealthCheck('streak-indexer', true)).toEqual({ failures: 0, alerted: false })
    expect(await streaks.recordHealthCheck('gone', false)).toBeNull()
    const row = await env.DB.prepare("SELECT updated_at FROM indexers WHERE id = 'streak-indexer'").first()
    expect(row).toEqual({ updated_at: at })
  })
})

it('excludes retired primary sources while preserving their stored rows', async () => {
  await env.DB.prepare(
    `INSERT INTO metadata_sources (id, provider, role, connection, options, is_enabled, created_at, updated_at)
     VALUES ('retired-music', 'musicbrainz', 'primary', 'direct', '{}', 1, 1, 1)`,
  ).run()
  const { mediaSourcesRepo } = repos()
  expect(await mediaSourcesRepo.get('retired-music')).toBeNull()
  expect(await mediaSourcesRepo.list()).toEqual([])
  expect(await stored('musicbrainz')).toMatchObject([{ id: 'retired-music', connection: 'direct' }])
})
