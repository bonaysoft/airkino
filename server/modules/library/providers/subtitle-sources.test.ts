import { afterEach, describe, expect, it, vi } from 'vitest'
import { SubtitleCredentialsRejectedError, type SubtitleQuery, SubtitleQuotaError } from '../ports'
import { createSubtitleProviders, episodeTagOf, openSubtitlesSearchUrl, pickAssrtFile } from './subtitle-sources'

afterEach(() => vi.unstubAllGlobals())

function stubFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const fetch = vi.fn(async (input: string | URL, init?: RequestInit) => handler(input.toString(), init))
  vi.stubGlobal('fetch', fetch)
  return fetch
}

const movie: SubtitleQuery = {
  kind: 'movie',
  tmdbId: 693134,
  imdbId: 'tt15239678',
  title: '沙丘2',
  originalTitle: 'Dune: Part Two',
  year: 2024,
  seasonNumber: null,
  episodeNumber: null,
  fileName: 'Dune.Part.Two.2024.2160p.WEB-DL.mkv',
}
const episode: SubtitleQuery = {
  ...movie,
  kind: 'episode',
  tmdbId: 94605,
  title: '双城之战',
  originalTitle: 'Arcane',
  year: 2021,
  seasonNumber: 2,
  episodeNumber: 3,
  fileName: 'Arcane.S02E03.1080p.mkv',
}

describe('assrt.net', () => {
  const { assrt } = createSubtitleProviders()

  it('checks the token before it is trusted', async () => {
    const { assrt } = createSubtitleProviders()
    const fetch = stubFetch(() => Response.json({ user: { result: 'succeed', quota: 5 }, status: 0 }))
    await expect(assrt.verify({ apiKey: 'token' })).resolves.toBeUndefined()
    expect(new URL(String(fetch.mock.calls[0][0])).pathname).toBe('/v1/user/quota')
    expect(fetch.mock.calls[0][1]?.headers).toMatchObject({ Authorization: 'Bearer token' })

    stubFetch(() => Response.json({ errmsg: 'invalid token', status: 20001 }, { status: 400 }))
    const rejected = await assrt.verify({ apiKey: 'bad' }).catch((error: unknown) => error)
    expect(rejected).toBeInstanceOf(SubtitleCredentialsRejectedError)
    expect((rejected as Error).message).toBe('assrt.net does not know this API token.')
  })

  it('searches by release name, then by title, and reads the languages', async () => {
    const fetch = stubFetch((url) => {
      const q = new URL(url).searchParams.get('q')
      if (q === 'Dune.Part.Two.2024.2160p.WEB-DL') return Response.json({ status: 0, sub: { subs: {} } })
      return Response.json({
        status: 0,
        sub: {
          subs: [
            {
              id: 11,
              videoname: 'Dune.Part.Two.2024.2160p.WEB-DL',
              lang: { langlist: { langdou: true, langchs: true } },
            },
            { id: 12, lang: { langlist: { langcht: true } }, down_count: 5 },
            { id: 13, lang: { langlist: { langeng: true } }, vote_machine_translate: 1 },
            { id: 14, lang: { langlist: { langjap: true } } },
          ],
        },
      })
    })
    const found = await assrt.search({ apiKey: 'token' }, movie)
    expect(found.map((item) => [item.ref, item.language, item.bilingual, item.machineTranslated])).toEqual([
      ['11', 'zh-Hans', true, false],
      ['12', 'zh-Hant', false, false],
      ['13', 'en', false, true],
    ])
    expect(fetch.mock.calls.map(([url]) => new URL(url).searchParams.get('q'))).toEqual([
      'Dune.Part.Two.2024.2160p.WEB-DL',
      'Dune: Part Two 2024',
    ])
    expect(fetch.mock.calls[0][1]?.headers).toMatchObject({ Authorization: 'Bearer token' })
  })

  it('keeps only subtitles for the episode, or season packs', async () => {
    stubFetch(() =>
      Response.json({
        status: 0,
        sub: {
          subs: [
            { id: 1, videoname: 'Arcane.S02E03.1080p', lang: { langlist: { langchs: true } } },
            { id: 2, videoname: 'Arcane.S02E04.1080p', lang: { langlist: { langchs: true } } },
            { id: 3, native_name: '双城之战 第2季第3集', lang: { langlist: { langchs: true } } },
            { id: 4, videoname: 'Arcane S02 Complete', lang: { langlist: { langchs: true } } },
          ],
        },
      }),
    )
    const found = await assrt.search({ apiKey: 'token' }, episode)
    expect(found.map((item) => [item.ref, item.episodeTag])).toEqual([
      ['1', 'S02E03'],
      ['3', 'S02E03'],
      ['4', 'S02E03'],
    ])
  })

  it('downloads the file of the right episode and language from a pack', async () => {
    stubFetch((url) => {
      if (url.includes('/sub/detail')) {
        return Response.json({
          status: 0,
          sub: {
            subs: [
              {
                filename: 'Arcane.S02.rar',
                url: 'https://file.assrt.test/pack.rar',
                filelist: [
                  { f: 'Arcane.S02E02.chs.srt', url: 'https://file.assrt.test/e2' },
                  { f: 'Arcane.S02E03.eng.srt', url: 'https://file.assrt.test/e3-en' },
                  { f: 'Arcane.S02E03.chs.ass', url: 'https://file.assrt.test/e3-chs' },
                ],
              },
            ],
          },
        })
      }
      return new Response(url === 'https://file.assrt.test/e3-chs' ? 'chs' : 'wrong')
    })
    const file = await assrt.download(
      { apiKey: 'token' },
      {
        source: 'assrt',
        ref: '4',
        episodeTag: 'S02E03',
        language: 'zh-Hans',
        bilingual: false,
        releaseName: null,
        exactMatch: false,
        downloads: 0,
        machineTranslated: false,
      },
    )
    expect(file.fileName).toBe('Arcane.S02E03.chs.ass')
    expect(new TextDecoder().decode(file.bytes)).toBe('chs')
  })

  it('says when the quota is used up or the token is wrong', async () => {
    stubFetch(() => Response.json({ status: 30900, errmsg: 'you are exceeding request limits' }))
    await expect(assrt.search({ apiKey: 'token' }, movie)).rejects.toBeInstanceOf(SubtitleQuotaError)
    stubFetch(() => Response.json({ status: 20001, errmsg: 'invalid token' }))
    await expect(assrt.search({ apiKey: 'bad' }, movie)).rejects.toThrow('does not know this API token')
    stubFetch(() => Response.json({ status: 30000, errmsg: 'server is encounting errors' }))
    await expect(assrt.search({ apiKey: 'token' }, movie)).rejects.toThrow('server is encounting errors')
  })

  it('takes no archive it cannot open', () => {
    const candidate = { language: 'zh-Hans' as const, bilingual: false, episodeTag: null }
    expect(pickAssrtFile([{ f: 'Dune.rar', url: 'https://x.test/a.rar' }], candidate)).toBeNull()
    expect(
      pickAssrtFile(
        [
          { f: 'Dune.cht.srt', url: 'https://x.test/cht' },
          { f: 'Dune.chs.srt', url: 'https://x.test/chs' },
        ],
        candidate,
      ),
    ).toEqual({ url: 'https://x.test/chs', name: 'Dune.chs.srt' })
    expect(episodeTagOf(1, 2)).toBe('S01E02')
    expect(episodeTagOf(null, 2)).toBeNull()
  })
})

describe('OpenSubtitles', () => {
  const credentials = { apiKey: 'key', username: 'me', password: 'secret' }

  it('searches by TMDB id with the parameters sorted', () => {
    expect(openSubtitlesSearchUrl(movie)).toBe(
      'https://api.opensubtitles.com/api/v1/subtitles?languages=en%2Czh-cn%2Czh-tw&tmdb_id=693134',
    )
    expect(openSubtitlesSearchUrl(episode)).toBe(
      'https://api.opensubtitles.com/api/v1/subtitles?episode_number=3&languages=en%2Czh-cn%2Czh-tw&parent_tmdb_id=94605&season_number=2',
    )
  })

  it('lists candidates, signs in once and downloads through the account', async () => {
    const { opensubtitles } = createSubtitleProviders()
    const fetch = stubFetch((url, init) => {
      if (url.includes('/subtitles?')) {
        return Response.json({
          data: [
            {
              attributes: {
                language: 'zh-CN',
                release: 'Dune.Part.Two.2024.简英双语',
                download_count: 40,
                moviehash_match: true,
                files: [{ file_id: 101, file_name: 'a.srt' }],
              },
            },
            { attributes: { language: 'en', ai_translated: true, files: [{ file_id: 102 }] } },
            { attributes: { language: 'fr', files: [{ file_id: 103 }] } },
          ],
        })
      }
      if (url.endsWith('/login')) {
        expect(JSON.parse(String(init?.body))).toEqual({ username: 'me', password: 'secret' })
        return Response.json({ token: 'jwt', base_url: 'vip-api.opensubtitles.com' })
      }
      if (url.endsWith('/download')) {
        expect(init?.headers).toMatchObject({ Authorization: 'Bearer jwt', 'Api-Key': 'key' })
        return Response.json({ link: 'https://dl.opensubtitles.test/101', file_name: 'Dune.srt', remaining: 19 })
      }
      return new Response('1\n00:00:01,000 --> 00:00:02,000\n你好\n')
    })
    const found = await opensubtitles.search(credentials, movie)
    expect(
      found.map((item) => [item.ref, item.language, item.bilingual, item.exactMatch, item.machineTranslated]),
    ).toEqual([
      ['101', 'zh-Hans', true, true, false],
      ['102', 'en', false, false, true],
    ])
    expect(fetch.mock.calls[0][1]?.headers).toMatchObject({ 'Api-Key': 'key', 'User-Agent': 'Airtrove v1.0' })
    const file = await opensubtitles.download(credentials, found[0])
    await opensubtitles.download(credentials, found[1])
    expect(file.fileName).toBe('Dune.srt')
    expect(fetch.mock.calls.filter(([url]) => String(url).endsWith('/login'))).toHaveLength(1)
    expect(fetch.mock.calls.some(([url]) => url === 'https://vip-api.opensubtitles.com/api/v1/download')).toBe(true)
  })

  it('asks the account whether it takes these credentials before they are kept', async () => {
    const fetch = stubFetch(() => Response.json({ token: 'jwt', base_url: 'vip-api.opensubtitles.com' }))
    await expect(createSubtitleProviders().opensubtitles.verify(credentials)).resolves.toBeUndefined()
    expect(String(fetch.mock.calls[0][0])).toBe('https://api.opensubtitles.com/api/v1/login')
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual({ username: 'me', password: 'secret' })

    stubFetch(() => Response.json({ message: 'You cannot consume this service' }, { status: 403 }))
    const rejected = await createSubtitleProviders()
      .opensubtitles.verify(credentials)
      .catch((error: unknown) => error)
    expect(rejected).toBeInstanceOf(SubtitleCredentialsRejectedError)
  })

  it('says when the daily downloads are used up, and when it needs an account', async () => {
    const { opensubtitles } = createSubtitleProviders()
    stubFetch((url) =>
      url.endsWith('/login')
        ? Response.json({ token: 'jwt' })
        : Response.json(
            {
              message: 'You have downloaded your allowed 20 subtitles for 24h',
              reset_time_utc: '2026-12-03T08:00:00Z',
            },
            { status: 406 },
          ),
    )
    const candidate = {
      source: 'opensubtitles' as const,
      ref: '101',
      episodeTag: null,
      language: 'zh-Hans' as const,
      bilingual: false,
      releaseName: null,
      exactMatch: false,
      downloads: 0,
      machineTranslated: false,
    }
    const quota = await opensubtitles.download(credentials, candidate).catch((error: unknown) => error)
    expect(quota).toBeInstanceOf(SubtitleQuotaError)
    expect((quota as SubtitleQuotaError).resetAt).toBe('2026-12-03T08:00:00Z')
    await expect(opensubtitles.download({ apiKey: 'key' }, candidate)).rejects.toThrow('needs an account')
    stubFetch(() => Response.json({ message: 'Invalid API key' }, { status: 403 }))
    await expect(opensubtitles.search(credentials, movie)).rejects.toThrow('refused the API key')
  })

  it('signs in again when the site has let the session expire [spec: subtitles/session-renewed]', async () => {
    const { opensubtitles } = createSubtitleProviders()
    let signIns = 0
    let downloads = 0
    stubFetch((url, init) => {
      if (url.startsWith('https://dl.opensubtitles.test/'))
        return new Response('1\n00:00:01,000 --> 00:00:02,000\n你好\n')
      if (url.endsWith('/login')) {
        signIns += 1
        return Response.json({ token: `jwt-${signIns}` })
      }
      downloads += 1
      if (downloads === 2) return Response.json({ message: 'invalid token' }, { status: 500 })
      expect(init?.headers).toMatchObject({ Authorization: `Bearer jwt-${signIns}` })
      return Response.json({ link: 'https://dl.opensubtitles.test/101', file_name: 'Dune.srt' })
    })
    const candidate = {
      source: 'opensubtitles' as const,
      ref: '101',
      episodeTag: null,
      language: 'zh-Hans' as const,
      bilingual: false,
      releaseName: null,
      exactMatch: false,
      downloads: 0,
      machineTranslated: false,
    }

    await opensubtitles.download(credentials, candidate)
    await expect(opensubtitles.download(credentials, candidate)).resolves.toMatchObject({ fileName: 'Dune.srt' })
    expect(signIns).toBe(2)
  })
})
