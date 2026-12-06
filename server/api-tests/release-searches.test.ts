import { env } from 'cloudflare:test'
import { createDb } from '@server/db/client'
import { createReleaseSearchesRepo } from '@server/modules/acquisition/wiring'
import type { IndexerSearchItem } from '@shared/types/acquisition'
import { beforeEach, describe, expect, it } from 'vitest'

const USER_ID = 'release-search-user'
const NOW = Date.parse('2026-08-18T00:30:00.000Z')

beforeEach(async () => {
  await env.DB.prepare('INSERT INTO users (id, name, email, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(USER_ID, 'Release Search Tester', 'searches@airkino.test', 'user', Date.now(), Date.now())
    .run()
})

describe('release searches in D1', () => {
  it('keeps a member’s search for its hour and finds each release it showed', async () => {
    const repo = createReleaseSearchesRepo(createDb(env))
    const id = crypto.randomUUID()
    const releases = Array.from({ length: 50 }, (_, index) => ({ id: releaseId(index), item: item(index) }))
    await repo.save({
      id,
      userId: USER_ID,
      querySignature: '{"q":"The Martian"}',
      releases,
      expiresAt: '2026-08-18T01:00:00.000Z',
      createdAt: '2026-08-18T00:00:00.000Z',
    })

    await expect(repo.get(USER_ID, id, NOW)).resolves.toMatchObject({
      id,
      querySignature: '{"q":"The Martian"}',
      expiresAt: '2026-08-18T01:00:00.000Z',
    })
    expect((await repo.get(USER_ID, id, NOW))?.releases).toHaveLength(50)
    await expect(repo.findRelease(USER_ID, releaseId(49), NOW)).resolves.toEqual({
      item: item(49),
      expiresAt: '2026-08-18T01:00:00.000Z',
    })
    // Another member's search, a release it never showed and an expired search find nothing.
    await expect(repo.get('another-user', id, NOW)).resolves.toBeNull()
    await expect(repo.findRelease('another-user', releaseId(49), NOW)).resolves.toBeNull()
    await expect(repo.findRelease(USER_ID, releaseId(50), NOW)).resolves.toBeNull()
    const later = Date.parse('2026-08-18T02:00:00.000Z')
    await expect(repo.get(USER_ID, id, later)).resolves.toBeNull()
    await expect(repo.findRelease(USER_ID, releaseId(1), later)).resolves.toBeNull()

    await expect(repo.purgeExpired(later, 100)).resolves.toBe(1)
    expect(await env.DB.prepare('SELECT COUNT(*) AS total FROM release_searches').first()).toEqual({ total: 0 })
  })

  it('replaces the tables it was cut from', async () => {
    const tables = await env.DB.prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('indexer_preferences', 'release_candidate_snapshots', 'torrent_query_snapshots', 'music_download_keys', 'music_track_availability')`,
    ).all()
    expect(tables.results).toEqual([])
  })
})

function releaseId(index: number): string {
  return `torrent:${String(index).padStart(64, '0')}`
}

function item(index: number): IndexerSearchItem {
  return {
    id: `release-${index}`,
    downloadTarget: null,
    title: `The Martian 2015 release ${index}`,
    fileName: null,
    indexer: 'Test Indexer',
    size: 1_000 + index,
    seeders: index,
    leechers: 0,
    files: 1,
    protocol: 'torrent',
    publishDate: null,
    downloadUrl: `https://indexer.test/download/${index}`,
    magnetUrl: null,
    infoUrl: null,
    infoHash: null,
    categories: ['Movies'],
    categoryIds: [2000],
    indexerFlags: [],
    imdbId: null,
    tmdbId: 286217,
    tvdbId: null,
  }
}
