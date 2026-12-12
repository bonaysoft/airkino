import { env } from 'cloudflare:test'
import { D1_MAX_BOUND_PARAMETERS } from '@server/db/client'
import { describe, expect, it, vi } from 'vitest'
import { fileVideo, testLibrary } from './library-fixtures'

const movie = {
  storageId: 'drive',
  mediaType: 'movie',
  tmdbId: 123,
  fileName: 'Movie.mkv',
  objectKey: 'Movie.mkv',
} as const
const entry = { key: movie.objectKey, revision: 'v1' }

function revisions() {
  const { markUnchangedSeen, rememberRevisions } = testLibrary().libraryCatalog
  if (!markUnchangedSeen || !rememberRevisions) throw new Error('D1 catalog must support scan revisions')
  return { markUnchangedSeen, rememberRevisions }
}

describe('media file scan revisions in D1', () => {
  it('refreshes only unchanged files across batches and preserves their revisions for the next scan', async () => {
    const { rememberRevisions } = revisions()
    const { itemId } = await fileVideo(movie)
    const entries = Array.from({ length: 241 }, (_, n) => ({ key: `Films/'电影${n}.mkv`, revision: `r"${n}` }))
    await env.DB.prepare(
      `INSERT INTO jf_media_files (id, item_id, storage_id, remote_id, remote_path, file_name, container, created_at, updated_at)
       SELECT key, ?, 'drive', value, value, value, 'mkv', 1, 1 FROM json_each(?)`,
    )
      .bind(itemId, JSON.stringify(entries.map(({ key }) => key)))
      .run()
    const changed = entries.map((file, i) => (i % 3 === 0 ? { ...file, revision: 'different' } : file))
    const hits = new Set(entries.filter((_, i) => i % 3 !== 0).map(({ key }) => key))
    const statements = vi.spyOn(env.DB, 'prepare')
    try {
      await rememberRevisions('drive', entries)
      const { markUnchangedSeen } = revisions()
      expect(await markUnchangedSeen('drive', [...changed, entry], 10)).toEqual(hits)
      expect(await markUnchangedSeen('drive', changed, 20)).toEqual(hits)
      expect(statements.mock.calls.length).toBeGreaterThan(0)
      expect(statements.mock.calls.length).toBeLessThanOrEqual(12)
      for (const [query] of statements.mock.calls)
        expect(query.match(/\?/g)?.length).toBeLessThanOrEqual(D1_MAX_BOUND_PARAMETERS)
    } finally {
      statements.mockRestore()
    }
    for (const file of await testLibrary().libraryCatalog.filesOf('drive')) {
      if (file.key !== entry.key) expect(file.updatedAt).toBe(hits.has(file.key) ? 20 : 1)
    }
  })

  it('isolates identical keys across storages, misses absent files, and clears failed revisions', async () => {
    const { markUnchangedSeen, rememberRevisions } = revisions()
    await rememberRevisions('drive', [entry])
    const file = await fileVideo(movie)
    await fileVideo({ ...movie, storageId: 'other' })
    const at = file.updatedAt + 1000
    expect(await markUnchangedSeen('drive', [entry], at)).toEqual(new Set())
    await rememberRevisions('drive', [entry])
    expect(await markUnchangedSeen('other', [entry], at)).toEqual(new Set())
    await rememberRevisions('other', [entry])
    await rememberRevisions('drive', [{ key: entry.key, revision: null }])
    expect(await markUnchangedSeen('drive', [entry], at)).toEqual(new Set())
    expect(await markUnchangedSeen('other', [entry], at)).toEqual(new Set([entry.key]))
    expect((await testLibrary().libraryCatalog.getFile(file.id))?.updatedAt).toBe(file.updatedAt)
  })

  it('invalidates even identical re-filings, rejects stale writes and never revives removed files', async () => {
    const { markUnchangedSeen, rememberRevisions } = revisions()
    const catalog = testLibrary().libraryCatalog
    const file = await fileVideo(movie)
    const at = file.updatedAt + 1000
    await rememberRevisions('drive', [{ ...entry, fileId: file.id, updatedAt: file.updatedAt }])
    expect(await markUnchangedSeen('drive', [entry], null)).toEqual(new Set([entry.key]))
    expect((await catalog.getFile(file.id))?.updatedAt).toBe(file.updatedAt)
    expect(await markUnchangedSeen('drive', [entry], at)).toEqual(new Set([entry.key]))
    await fileVideo(movie)
    expect(await markUnchangedSeen('drive', [entry], at)).toEqual(new Set())
    await rememberRevisions('drive', [entry])
    const replacement = await fileVideo({ ...movie, tmdbId: 456 })
    expect(replacement.id).toBe(file.id)
    expect(await markUnchangedSeen('drive', [entry], at)).toEqual(new Set())
    await rememberRevisions('drive', [{ ...entry, fileId: file.id, updatedAt: replacement.updatedAt - 1 }])
    expect(await markUnchangedSeen('drive', [entry], at)).toEqual(new Set())
    await rememberRevisions('drive', [entry])
    await catalog.removeFile(file.id)
    await rememberRevisions('drive', [entry])
    expect(await markUnchangedSeen('drive', [entry], at)).toEqual(new Set())
    const restored = await fileVideo(movie)
    await rememberRevisions('drive', [{ ...entry, fileId: file.id, updatedAt: restored.updatedAt }])
    expect(await markUnchangedSeen('drive', [entry], at)).toEqual(new Set())
    await rememberRevisions('drive', [entry])
    await env.DB.prepare('UPDATE jf_media_items SET deleted_at = 1 WHERE id = ?').bind(restored.itemId).run()
    expect(await markUnchangedSeen('drive', [entry], at)).toEqual(new Set())
  })

  it.each(['failed', 'no_match'])('keeps a pending %s eligible for identification', async (reason) => {
    const { markUnchangedSeen, rememberRevisions } = revisions()
    const file = await fileVideo(movie)
    await rememberRevisions('drive', [entry])
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO storages (id, name, kind, endpoint, bucket, credentials_encrypted, created_at, updated_at)
        VALUES ('drive', 'Drive', 's3', 'https://s3.test', 'media', 'encrypted', 1, 1)`),
      env.DB.prepare(`INSERT INTO jobs (id, kind, payload, status, run_after, created_at, updated_at)
        VALUES ('scan', 'storage_scan', '{}', 'queued', 0, 1, 1)`),
      env.DB.prepare(`INSERT INTO storage_unidentified_files
        (id, storage_id, scan_id, object_key, path, name, size_bytes, collection_type, status, reason, guess_title, created_at, updated_at)
        VALUES ('pending', 'drive', 'scan', ?, ?, ?, 1, 'movies', 'unidentified', ?, 'Movie', 1, 1)`).bind(
        entry.key,
        entry.key,
        entry.key,
        reason,
      ),
    ])
    const at = file.updatedAt + 1000
    expect(await markUnchangedSeen('drive', [entry], at)).toEqual(new Set())
    expect((await testLibrary().libraryCatalog.getFile(file.id))?.updatedAt).toBe(file.updatedAt)
    await testLibrary().unidentifiedFilesRepo.forget('drive', entry.key, at)
    expect(await markUnchangedSeen('drive', [entry], at)).toEqual(new Set([entry.key]))
  })
})
