import { ResourceConflictError } from '@server/kernel/errors'
import type { SubtitleSourceRecord } from '@server/modules/metadata'
import {
  createMemoryJobQueue,
  createMemoryJobsRepo,
  createMemorySiteSettingsRepo,
} from '@server/modules/platform/testing'
import { createSecretSealer } from '@server/modules/platform/usecases/secret-sealer'
import { createSiteSettings } from '@server/modules/platform/usecases/site-settings'
import { registrationWith } from '@server/test-support/site-settings'
import type { SubtitlePreferences } from '@shared/types/library'
import { describe, expect, it, vi } from 'vitest'
import {
  type FetchedSubtitleRecord,
  type MediaFileRecord,
  type SubtitleCandidate,
  SubtitleCredentialsRejectedError,
  SubtitleQuotaError,
  type SubtitleSearchState,
} from '../ports'
import type { LibraryDeps as Deps } from './deps'
import {
  getSubtitleCoverage,
  getSubtitlePreferences,
  listSubtitleSources,
  searchMissingSubtitlesAgain,
  searchSubtitles,
  updateSubtitlePreferences,
  updateSubtitleSource,
} from './subtitles'

const storedFilePlayback = vi.hoisted(() =>
  vi.fn(async () => ({ kind: 'redirect' as const, location: 'https://s3.test/Movies/x.srt' })),
)
vi.mock('./library-files', () => ({ storedFilePlayback }))

const SECRET = 'usecase-test-connector-credentials-secret-0123456789'
const DAY = 24 * 60 * 60 * 1000
const NOW = Date.UTC(2026, 11, 2, 8)

const ENGLISH_SRT = '1\n00:00:01,000 --> 00:00:02,000\nHello\n\n2\n00:00:03,000 --> 00:00:04,000\nWorld\n'
const CHINESE_SRT = '1\n00:00:01,000 --> 00:00:02,000\n你好\n'

const file: MediaFileRecord = {
  id: 'file-1',
  tmdbId: 693134,
  imdbId: 'tt15239678',
  mediaType: 'movie',
  seasonNumber: null,
  episodeNumber: null,
  storageId: 'storage-1',
  objectKey: 'Movies/Dune.Part.Two.2024.2160p.WEB-DL.mkv',
  fileName: 'Dune.Part.Two.2024.2160p.WEB-DL.mkv',
  sizeBytes: 1,
  quality: { resolution: '2160p', source: 'WEB-DL' } as MediaFileRecord['quality'],
  itemId: 'item-1',
  key: 'Movies/Dune.Part.Two.2024.2160p.WEB-DL.mkv',
  createdAt: NOW,
  updatedAt: NOW,
}

function candidate(overrides: Partial<SubtitleCandidate>): SubtitleCandidate {
  return {
    source: 'assrt',
    ref: '1',
    episodeTag: null,
    language: 'zh-Hans',
    bilingual: false,
    releaseName: null,
    exactMatch: false,
    downloads: 0,
    machineTranslated: false,
    ...overrides,
  }
}

const DEFAULTS: SubtitlePreferences = {
  primaryLanguage: 'zh-Hans',
  fallbackLanguage: 'zh-Hant',
  extraLanguage: 'en',
  preferBilingual: true,
  embeddedCounts: true,
  retryInterval: 'daily',
  retryDays: 30,
  autoSync: true,
  translation: { enabled: false, baseUrl: null, model: 'gpt-4o-mini', keyHint: null },
}

async function setup(
  options: {
    preferences?: Partial<SubtitlePreferences>
    translationKey?: string
    candidates?: SubtitleCandidate[]
    state?: SubtitleSearchState | null
    fetched?: FetchedSubtitleRecord[]
    fileName?: string
    stored?: Array<{ language: string; displayTitle: string }>
    sourceEnabled?: boolean
  } = {},
) {
  const siteSettingsRepo = createMemorySiteSettingsRepo()
  const siteSettings = createSiteSettings(
    siteSettingsRepo,
    createSecretSealer(() => SECRET),
  )
  await siteSettings.set('cloud_registration', registrationWith({ entitlements: ['pro'] }), NOW)
  await siteSettings.set('subtitle_preferences', { ...DEFAULTS, ...options.preferences }, NOW)
  if (options.translationKey) await siteSettings.set('subtitle_translation_key', options.translationKey, NOW)
  const sources: SubtitleSourceRecord[] = [
    {
      id: 'assrt',
      enabled: options.sourceEnabled ?? true,
      credentials: { apiKey: 'token' },
      status: null,
      message: null,
      resetAt: null,
    },
  ]
  const fetched: FetchedSubtitleRecord[] = [...(options.fetched ?? [])]
  const searches = new Map<string, SubtitleSearchState>()
  const target = { ...file, fileName: options.fileName ?? file.fileName }
  const provider = {
    verify: vi.fn(async () => {}),
    search: vi.fn(async () => options.candidates ?? []),
    download: vi.fn(async (_credentials: unknown, item: SubtitleCandidate) => ({
      fileName: `${item.ref}.srt`,
      bytes: new TextEncoder().encode(item.language === 'en' ? ENGLISH_SRT : CHINESE_SRT),
    })),
  }
  const translator = {
    translate: vi.fn(async (_config: unknown, lines: readonly string[]) => lines.map((line) => `译${line}`)),
  }
  const deps = {
    jobsRepo: createMemoryJobsRepo(),
    jobQueue: createMemoryJobQueue(),
    subtitlesRepo: {
      listForFile: vi.fn(async () =>
        (options.stored ?? []).map((item, index) => ({
          id: `stored-${index}`,
          storageId: 'storage-1',
          remoteId: `Movies/x.${index}.srt`,
          fileName: `x.${index}.srt`,
          codec: 'srt',
          isDefault: false,
          isForced: false,
          ...item,
        })),
      ),
    },
    subtitleSettingsRepo: {
      listSources: vi.fn(async () => sources),
      saveSource: vi.fn(async (record: SubtitleSourceRecord) => {
        const index = sources.findIndex((item) => item.id === record.id)
        if (index >= 0) sources[index] = record
        else sources.push(record)
      }),
      setSourceStatus: vi.fn(async (id: string, status: Partial<SubtitleSourceRecord>) => {
        Object.assign(sources.find((item) => item.id === id) ?? {}, status)
      }),
    },
    fetchedSubtitlesRepo: {
      listForFile: vi.fn(async () => fetched.map(({ content: _content, ...rest }) => rest)),
      get: vi.fn(async (id: string) => fetched.find((item) => item.id === id) ?? null),
      add: vi.fn(async (record: FetchedSubtitleRecord) => fetched.push(record)),
      remove: vi.fn(async (ids: readonly string[]) => {
        for (const id of ids)
          fetched.splice(
            fetched.findIndex((item) => item.id === id),
            1,
          )
      }),
      countSince: vi.fn(async () => ({ assrt: 3 })),
      linkToCatalogue: vi.fn(async () => 0),
      listDue: vi.fn(async () => [
        {
          file: target,
          title: '沙丘2',
          originalTitle: 'Dune: Part Two',
          year: 2024,
          runtimeMs: 166 * 60_000,
          state: options.state ?? null,
        },
      ]),
      saveSearch: vi.fn(async (state: SubtitleSearchState) => searches.set(state.mediaFileId, state)),
      coverage: vi.fn(async () => ({ total: 10, withChinese: 7, external: 12, embedded: 2 })),
      listMissing: vi.fn(async () => ({
        items: [
          {
            mediaFileId: 'file-1',
            mediaType: 'movie' as const,
            tmdbId: 693134,
            title: '沙丘2',
            seasonNumber: null,
            episodeNumber: null,
            posterPath: '/p.jpg',
            machineTranslated: false,
            nextSearchAt: NOW + DAY,
            searched: true,
          },
          {
            mediaFileId: 'file-2',
            mediaType: 'series' as const,
            tmdbId: 94605,
            title: null,
            seasonNumber: 1,
            episodeNumber: 2,
            posterPath: null,
            machineTranslated: false,
            nextSearchAt: null,
            searched: false,
          },
        ],
        total: 3,
      })),
      requeueMissing: vi.fn(async () => 3),
    },
    subtitleProviders: { assrt: provider, opensubtitles: provider },
    subtitleTranslator: translator,
    siteSettings,
  } as unknown as Deps
  return { deps, fetched, searches, provider, translator, sources, siteSettingsRepo }
}

describe('subtitle search', () => {
  it('leaves the library alone while no source is on [spec: subtitles/no-source-needed]', async () => {
    const { deps, searches, provider } = await setup({ sourceEnabled: false })

    await expect(searchSubtitles(deps, SECRET, NOW)).resolves.toEqual({ searched: 0, linked: 0 })
    expect(deps.fetchedSubtitlesRepo.listDue).not.toHaveBeenCalled()
    expect(deps.fetchedSubtitlesRepo.saveSearch).not.toHaveBeenCalled()
    expect(provider.search).not.toHaveBeenCalled()
    expect(searches.size).toBe(0)

    await expect(searchMissingSubtitlesAgain(deps, NOW)).rejects.toThrow(
      'Turn on a subtitle source before looking for subtitles.',
    )
    expect(deps.fetchedSubtitlesRepo.requeueMissing).not.toHaveBeenCalled()
  })

  it('fetches the best Chinese subtitle and the English one [spec: subtitles/fetched-for-new-films]', async () => {
    const { deps, fetched, searches, provider } = await setup({
      candidates: [
        candidate({ ref: 'hant', language: 'zh-Hant', downloads: 99 }),
        candidate({ ref: 'hans', bilingual: true }),
        candidate({ ref: 'en', language: 'en' }),
      ],
    })
    await expect(searchSubtitles(deps, SECRET, NOW)).resolves.toMatchObject({ searched: 1 })
    expect(provider.search).toHaveBeenCalledWith(
      { apiKey: 'token' },
      expect.objectContaining({ kind: 'movie', tmdbId: 693134, originalTitle: 'Dune: Part Two', year: 2024 }),
    )
    expect(fetched.map((item) => [item.sourceRef, item.language, item.bilingual, item.origin])).toEqual([
      ['en', 'en', false, 'assrt'],
      ['hans', 'zh-Hans', true, 'assrt'],
    ])
    expect(fetched[1].content).toBe(CHINESE_SRT)
    expect(searches.get('file-1')).toMatchObject({ status: 'found', foundIn: 'fetched', nextSearchAt: null })
  })

  it('counts a Chinese subtitle stored beside the video or muxed into it as found', async () => {
    const stored = await setup({ stored: [{ language: 'chi', displayTitle: '简体中文' }] })
    await searchSubtitles(stored.deps, SECRET, NOW)
    expect(stored.searches.get('file-1')).toMatchObject({ status: 'found', foundIn: 'stored' })
    expect(stored.provider.search).not.toHaveBeenCalled()

    const muxed = await setup({ fileName: '沙丘2.2024.简繁内封.mkv' })
    await searchSubtitles(muxed.deps, SECRET, NOW)
    expect(muxed.searches.get('file-1')).toMatchObject({ status: 'found', foundIn: 'embedded' })

    const ignored = await setup({ fileName: '沙丘2.2024.简繁内封.mkv', preferences: { embeddedCounts: false } })
    await searchSubtitles(ignored.deps, SECRET, NOW)
    expect(ignored.searches.get('file-1')).toMatchObject({ status: 'missing' })
  })

  it('looks again daily until 30 days after the first search [spec: subtitles/missing-looked-for-again]', async () => {
    const first = await setup()
    await searchSubtitles(first.deps, SECRET, NOW)
    expect(first.searches.get('file-1')).toEqual({
      mediaFileId: 'file-1',
      status: 'missing',
      foundIn: null,
      attempts: 1,
      firstSearchedAt: NOW,
      lastSearchedAt: NOW,
      nextSearchAt: NOW + DAY,
    })

    const last = await setup({
      state: {
        mediaFileId: 'file-1',
        status: 'missing',
        foundIn: null,
        attempts: 30,
        firstSearchedAt: NOW - 30 * DAY,
        lastSearchedAt: NOW - DAY,
        nextSearchAt: NOW,
      },
    })
    await searchSubtitles(last.deps, SECRET, NOW)
    expect(last.searches.get('file-1')).toMatchObject({ attempts: 31, nextSearchAt: null })
  })

  it('lists the films still missing a Chinese subtitle and can look for all of them again [spec: subtitles/missing-looked-for-again]', async () => {
    const { deps } = await setup()
    const coverage = await getSubtitleCoverage(deps, NOW)
    expect(coverage).toMatchObject({ total: 10, withChinese: 7, external: 12, embedded: 2, missing: 3 })
    expect(coverage.missingSample.map((item) => [item.mediaFileId, item.nextSearchAt, item.posterUrl])).toEqual([
      ['file-1', new Date(NOW + DAY).toISOString(), 'https://image.tmdb.org/t/p/w92/p.jpg'],
      ['file-2', new Date(NOW).toISOString(), null],
    ])
    await expect(searchMissingSubtitlesAgain(deps, NOW)).resolves.toMatchObject({
      kind: 'accepted',
      run: { status: 'queued', trigger: 'manual' },
    })
    expect(deps.fetchedSubtitlesRepo.requeueMissing).toHaveBeenCalledWith(NOW)
  })

  it('rests a source out of quota until it comes back', async () => {
    const { deps, sources, provider, searches } = await setup()
    provider.search.mockRejectedValueOnce(new SubtitleQuotaError('used up', '2026-12-03T08:00:00.000Z'))
    await searchSubtitles(deps, SECRET, NOW)
    expect(sources[0]).toMatchObject({ status: 'quota', resetAt: '2026-12-03T08:00:00.000Z' })
    expect(searches.get('file-1')).toMatchObject({ status: 'missing' })
    const listed = await listSubtitleSources(deps, NOW)
    expect(listed[0]).toMatchObject({ id: 'assrt', status: 'quota', foundThisWeek: 3 })
    expect((await listSubtitleSources(deps, Date.parse('2026-12-03T09:00:00Z')))[0]).toMatchObject({ status: 'ok' })

    provider.search.mockClear()
    await searchSubtitles(deps, SECRET, NOW)
    expect(provider.search).not.toHaveBeenCalled()
  })

  it('fits the timings to a subtitle stored with the release', async () => {
    const reference = Array.from({ length: 40 }, (_, index) => {
      const start = 10_000 + index * 7_000 + (index % 3) * 1500
      return { start, end: start + 2000 }
    })
    const srt = (shift: number) =>
      reference
        .map((cue, index) => {
          const time = (ms: number) => new Date(ms + shift).toISOString().slice(11, 23).replace('.', ',')
          return `${index + 1}\n${time(cue.start)} --> ${time(cue.end)}\nline ${index}`
        })
        .join('\n\n')
    const { deps, fetched } = await setup({
      stored: [{ language: 'eng', displayTitle: 'English' }],
      candidates: [candidate({ ref: 'late' })],
      preferences: { extraLanguage: null },
    })
    const urls: string[] = []
    ;(deps as unknown as { storedFileProxy: unknown }).storedFileProxy = {
      fetch: async (request: { url: string }) => {
        urls.push(request.url)
        return new Response(srt(0))
      },
    }
    const download = (deps.subtitleProviders.assrt as unknown as { download: ReturnType<typeof vi.fn> }).download
    download.mockResolvedValueOnce({ fileName: 'late.srt', bytes: new TextEncoder().encode(srt(3000)) })
    await searchSubtitles(deps, SECRET, NOW)
    expect(urls).toEqual(['https://s3.test/Movies/x.srt'])
    expect(fetched).toHaveLength(1)
    expect(fetched[0]).toMatchObject({ syncScale: 1, syncOffsetMs: -3000 })
    expect(fetched[0].content).toContain('00:00:10,000 --> 00:00:12,000\nline 0')

    const off = await setup({
      stored: [{ language: 'eng', displayTitle: 'English' }],
      candidates: [candidate({ ref: 'late' })],
      preferences: { extraLanguage: null, autoSync: false },
    })
    ;(
      off.deps.subtitleProviders.assrt as unknown as { download: ReturnType<typeof vi.fn> }
    ).download.mockResolvedValueOnce({
      fileName: 'late.srt',
      bytes: new TextEncoder().encode(srt(3000)),
    })
    await searchSubtitles(off.deps, SECRET, NOW)
    expect(off.fetched[0]).toMatchObject({ syncScale: null, syncOffsetMs: null })
  })
})

describe('machine translation [spec: subtitles/machine-translation-fills-in]', () => {
  async function withTranslation(options: Parameters<typeof setup>[0] = {}) {
    return setup({
      ...options,
      translationKey: 'sk-test',
      preferences: {
        translation: { enabled: true, baseUrl: 'https://llm.test/v1', model: 'gpt-4o-mini', keyHint: 'test' },
        ...options.preferences,
      },
    })
  }

  it('translates the English subtitle into Chinese, marked, and keeps looking for a human one', async () => {
    const { deps, fetched, searches, translator } = await withTranslation({
      candidates: [candidate({ ref: 'en', language: 'en' })],
    })
    await searchSubtitles(deps, SECRET, NOW)
    expect(translator.translate).toHaveBeenCalledWith(
      { baseUrl: 'https://llm.test/v1', apiKey: 'sk-test', model: 'gpt-4o-mini' },
      ['Hello', 'World'],
      'zh-Hans',
    )
    const machine = fetched.find((item) => item.origin === 'machine')
    expect(machine).toMatchObject({ language: 'zh-Hans', format: 'srt' })
    expect(machine?.content).toBe(
      '1\n00:00:01,000 --> 00:00:02,000\n译Hello\n\n2\n00:00:03,000 --> 00:00:04,000\n译World\n',
    )
    expect(searches.get('file-1')).toMatchObject({ status: 'missing', nextSearchAt: NOW + DAY })
  })

  it('replaces the translation once a human Chinese subtitle turns up', async () => {
    const machine: FetchedSubtitleRecord = {
      id: 'machine-1',
      mediaFileId: 'file-1',
      language: 'zh-Hans',
      bilingual: false,
      origin: 'machine',
      sourceRef: null,
      releaseName: null,
      format: 'srt',
      content: CHINESE_SRT,
      syncScale: null,
      syncOffsetMs: null,
      createdAt: NOW - DAY,
    }
    const { deps, fetched, translator, searches } = await withTranslation({
      fetched: [machine],
      candidates: [candidate({ ref: 'human' })],
    })
    await searchSubtitles(deps, SECRET, NOW)
    expect(fetched.map((item) => [item.sourceRef, item.origin])).toEqual([['human', 'assrt']])
    expect(translator.translate).not.toHaveBeenCalled()
    expect(searches.get('file-1')).toMatchObject({ status: 'found', foundIn: 'fetched' })
  })

  it('translates nothing without an English subtitle', async () => {
    const none = await withTranslation()
    await searchSubtitles(none.deps, SECRET, NOW)
    expect(none.translator.translate).not.toHaveBeenCalled()
  })
})

describe('subtitle settings', () => {
  it('stores the translation key encrypted and shows only its end', async () => {
    const { deps, siteSettingsRepo } = await setup()
    await expect(
      updateSubtitlePreferences(deps, { translation: { enabled: true, baseUrl: 'https://llm.test/v1' } }),
    ).rejects.toBeInstanceOf(ResourceConflictError)
    const saved = await updateSubtitlePreferences(deps, {
      primaryLanguage: 'zh-Hant',
      fallbackLanguage: 'zh-Hant',
      retryDays: 90,
      translation: { enabled: true, baseUrl: ' https://llm.test/v1 ', apiKey: 'sk-abcd1234', model: ' ' },
    })
    expect(saved).toMatchObject({
      primaryLanguage: 'zh-Hant',
      fallbackLanguage: null,
      retryDays: 90,
      translation: { enabled: true, baseUrl: 'https://llm.test/v1', model: 'gpt-4o-mini', keyHint: '1234' },
    })
    expect(JSON.stringify(saved)).not.toContain('sk-abcd1234')
    const storedKey = siteSettingsRepo.rows.get('subtitle_translation_key')
    expect(storedKey?.value).toBeNull()
    expect(storedKey?.valueEncrypted).toMatch(/^v1\./u)
    expect(storedKey?.valueEncrypted).not.toContain('sk-abcd1234')
    expect(siteSettingsRepo.rows.get('subtitle_preferences')?.value).not.toContain('sk-abcd1234')
    const cleared = await updateSubtitlePreferences(deps, { translation: { enabled: false, apiKey: '' } })
    expect(cleared.translation).toMatchObject({ enabled: false, keyHint: null })
    expect(siteSettingsRepo.rows.has('subtitle_translation_key')).toBe(false)
    expect(await getSubtitlePreferences(deps)).toEqual(cleared)
  })

  it('keeps credentials the site refused out of the store [spec: subtitles/credentials-checked]', async () => {
    const { deps, sources, provider } = await setup()
    provider.verify.mockRejectedValueOnce(
      new SubtitleCredentialsRejectedError('OpenSubtitles refused the API key or account: Invalid API key'),
    )

    await expect(
      updateSubtitleSource(deps, 'opensubtitles', {
        enabled: true,
        apiKey: 'k',
        username: 'me',
        password: 'wrong',
      }),
    ).rejects.toThrow('Invalid API key')
    expect(provider.verify).toHaveBeenCalledWith({ apiKey: 'k', username: 'me', password: 'wrong' })
    expect(sources.find((item) => item.id === 'opensubtitles') ?? null).toBeNull()
  })

  it('keeps credentials the site takes but has no downloads left for [spec: subtitles/credentials-checked]', async () => {
    const { deps, sources, provider } = await setup()
    const resetAt = new Date(Date.now() + 60 * 60 * 1000).toISOString()
    provider.verify.mockRejectedValueOnce(new SubtitleQuotaError('OpenSubtitles: used up', resetAt))

    const saved = await updateSubtitleSource(deps, 'opensubtitles', {
      enabled: true,
      apiKey: 'k',
      username: 'me',
      password: 'plain-text-password',
    })
    expect(saved).toMatchObject({
      enabled: true,
      configured: true,
      status: 'quota',
      resetAt,
    })
    expect(sources.find((item) => item.id === 'opensubtitles')?.credentials).toEqual({
      apiKey: 'k',
      username: 'me',
      password: 'plain-text-password',
    })
  })

  it('turns a source on only with its credentials, and starts afresh when they change', async () => {
    const { deps, sources } = await setup()
    await expect(updateSubtitleSource(deps, 'opensubtitles', { enabled: true, apiKey: 'k' })).rejects.toThrow(
      'a username and a password',
    )
    const on = await updateSubtitleSource(deps, 'opensubtitles', {
      enabled: true,
      apiKey: 'k',
      username: 'me',
      password: 'plain-text-password',
    })
    expect(on).toMatchObject({ id: 'opensubtitles', enabled: true, configured: true, username: 'me', status: null })
    const record = sources.find((item) => item.id === 'opensubtitles')
    expect(record?.credentials).toEqual({ apiKey: 'k', username: 'me', password: 'plain-text-password' })
    await expect(updateSubtitleSource(deps, 'opensubtitles', { enabled: false })).resolves.toMatchObject({
      enabled: false,
      configured: true,
    })
    sources[0].status = 'error'
    await expect(updateSubtitleSource(deps, 'assrt', { apiKey: 'new' })).resolves.toMatchObject({
      status: null,
      enabled: true,
    })
    await expect(updateSubtitleSource(deps, 'assrt', { enabled: true, apiKey: '' })).rejects.toThrow(
      'needs an API token',
    )
  })
})
