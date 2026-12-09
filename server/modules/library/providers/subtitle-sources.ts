import { readBoundedBody } from '@server/kernel/bounded-body'
import { ResourceUpstreamError } from '@server/kernel/errors'
import type { SubtitleSourceCredentials } from '@server/modules/metadata'
import type { SubtitleLanguage } from '@shared/types/library'
import type { SubtitleSourceId } from '@shared/types/metadata'
import { subtitleFormatOf, subtitleLanguageOf } from '../domain/subtitle-search'
import {
  type SubtitleCandidate,
  SubtitleCredentialsRejectedError,
  type SubtitleProvider,
  type SubtitleQuery,
  SubtitleQuotaError,
} from '../ports'

const ASSRT_BASE = 'https://api.assrt.net/v1'
const OPENSUBTITLES_BASE = 'https://api.opensubtitles.com/api/v1'
const USER_AGENT = 'Airtrove v1.0'
const TIMEOUT_MS = 15_000
const MAX_SUBTITLE_FILE_BYTES = 32 * 1024 * 1024

async function call(source: string, url: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch (error) {
    throw new ResourceUpstreamError(`${source} did not answer: ${error instanceof Error ? error.message : error}`)
  }
}

async function readBytes(source: string, url: string): Promise<Uint8Array> {
  const response = await call(source, url, { headers: { 'User-Agent': USER_AGENT } })
  if (!response.ok) throw new ResourceUpstreamError(`${source} would not hand over the file (HTTP ${response.status}).`)
  return readBoundedBody(response, MAX_SUBTITLE_FILE_BYTES)
}

export function episodeTagOf(season: number | null, episode: number | null): string | null {
  if (season === null || episode === null) return null
  return `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`
}

function mentionsEpisode(name: string, tag: string): boolean {
  const match = tag.match(/^S(\d+)E(\d+)$/)
  if (!match) return false
  const [season, episode] = [Number(match[1]), Number(match[2])]
  const pattern = new RegExp(
    `s0*${season}\\s*\\.?e0*${episode}(?!\\d)|第\\s*0*${season}\\s*季\\s*第\\s*0*${episode}\\s*集`,
    'i',
  )
  return pattern.test(name)
}

function isSeasonPack(name: string): boolean {
  if (/s\d+\s*\.?e\d+|第\s*\d+\s*集/i.test(name)) return false
  return /全|complete|合集|(?:^|[^a-z0-9])s\d{1,2}(?![\de])|第\s*\d+\s*季/i.test(name)
}

interface AssrtSub {
  id?: number
  native_name?: string
  videoname?: string
  vote_machine_translate?: number
  down_count?: number
  lang?: { langlist?: Record<string, boolean>; desc?: string }
  filename?: string
  url?: string
  filelist?: Array<{ url?: string; f?: string }>
}

interface AssrtResponse {
  status?: number
  errmsg?: string
  sub?: { subs?: AssrtSub[] | Record<string, never> }
}

async function assrt(token: string, endpoint: string, params: Record<string, string>): Promise<AssrtSub[]> {
  const url = new URL(`${ASSRT_BASE}/${endpoint}`)
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)
  const response = await call('assrt.net', url.toString(), {
    headers: { Authorization: `Bearer ${token}`, 'User-Agent': USER_AGENT },
  })
  const body = (await response.json().catch(() => ({}))) as AssrtResponse
  if (body.status === 30900 || response.status === 509) {
    throw new SubtitleQuotaError('assrt.net: over 20 calls a minute.', new Date(Date.now() + 60_000).toISOString())
  }
  if (body.status === 20001) throw new SubtitleCredentialsRejectedError('assrt.net does not know this API token.')
  if (body.status !== 0) {
    throw new ResourceUpstreamError(`assrt.net answered ${body.errmsg ?? `status ${body.status ?? response.status}`}.`)
  }
  return Array.isArray(body.sub?.subs) ? body.sub.subs : []
}

function assrtLanguage(sub: AssrtSub): { language: SubtitleLanguage; bilingual: boolean } | null {
  const list = sub.lang?.langlist ?? {}
  const desc = sub.lang?.desc ?? ''
  const chs = Boolean(list.langchs) || /简/.test(desc)
  const cht = Boolean(list.langcht) || /繁/.test(desc)
  const eng = Boolean(list.langeng) || /英/.test(desc)
  const dual = Boolean(list.langdou) || /双语/.test(desc)
  if (chs || (dual && !cht)) return { language: 'zh-Hans', bilingual: dual || eng }
  if (cht) return { language: 'zh-Hant', bilingual: dual || eng }
  if (eng) return { language: 'en', bilingual: false }
  return null
}

function assrtQueries(query: SubtitleQuery): Array<Record<string, string>> {
  const queries: Array<Record<string, string>> = []
  const stem = query.fileName.replace(/\.[^.]+$/, '')
  if (stem.length >= 3) queries.push({ q: stem, no_muxer: '1', cnt: '15' })
  const name = query.originalTitle ?? query.title
  const tag = episodeTagOf(query.seasonNumber, query.episodeNumber)
  if (name) {
    const q = query.kind === 'episode' && tag ? `${name} ${tag}` : [name, query.year].filter(Boolean).join(' ')
    if (q.length >= 3 && q !== stem) queries.push({ q, cnt: '15' })
  }
  return queries
}

const LANGUAGE_FILE_HINTS: Record<SubtitleLanguage, RegExp> = {
  'zh-Hans': /chs|简|sc|gb|zh-?cn|zh-?hans/i,
  'zh-Hant': /cht|繁|tc|big5|zh-?tw|zh-?hant/i,
  en: /eng|(?:^|[^a-z])en(?:[^a-z]|$)|english/i,
}

export function pickAssrtFile(
  files: ReadonlyArray<{ url?: string; f?: string }>,
  candidate: Pick<SubtitleCandidate, 'language' | 'bilingual' | 'episodeTag'>,
): { url: string; name: string } | null {
  const usable = files
    .filter((file): file is { url: string; f: string } => Boolean(file.url && file.f && subtitleFormatOf(file.f)))
    .filter((file) => !candidate.episodeTag || mentionsEpisode(file.f, candidate.episodeTag))
  const score = (name: string) =>
    (LANGUAGE_FILE_HINTS[candidate.language].test(name) ? 4 : 0) +
    (candidate.bilingual && /双语|chs[&+._-]?eng|简英|繁英/i.test(name) ? 2 : 0) +
    (subtitleFormatOf(name) === 'ass' ? 1 : 0)
  const best = [...usable].sort((a, b) => score(b.f) - score(a.f))[0]
  return best ? { url: best.url, name: best.f } : null
}

const assrtProvider: SubtitleProvider = {
  async verify(credentials) {
    await assrt(credentials.apiKey, 'user/quota', {})
  },

  async search(credentials, query) {
    const tag = query.kind === 'episode' ? episodeTagOf(query.seasonNumber, query.episodeNumber) : null
    for (const params of assrtQueries(query)) {
      const subs = await assrt(credentials.apiKey, 'sub/search', params)
      const candidates = subs.flatMap((sub): SubtitleCandidate[] => {
        const language = sub.id ? assrtLanguage(sub) : null
        if (!language || !sub.id) return []
        const names = `${sub.videoname ?? ''} ${sub.native_name ?? ''}`
        if (tag && !mentionsEpisode(names, tag) && !isSeasonPack(names)) return []
        return [
          {
            source: 'assrt',
            ref: String(sub.id),
            episodeTag: tag,
            ...language,
            releaseName: sub.videoname ?? null,
            exactMatch: false,
            downloads: sub.down_count ?? 0,
            machineTranslated: Boolean(sub.vote_machine_translate),
          },
        ]
      })
      if (candidates.length) return candidates
    }
    return []
  },

  async download(credentials, candidate) {
    const [detail] = await assrt(credentials.apiKey, 'sub/detail', { id: candidate.ref })
    if (!detail) throw new ResourceUpstreamError('assrt.net no longer has this subtitle.')
    const file = pickAssrtFile(
      detail.filelist?.length ? detail.filelist : [{ url: detail.url, f: detail.filename }],
      candidate,
    )
    if (!file) throw new ResourceUpstreamError('This assrt.net subtitle has no SubRip or ASS file Airtrove can use.')
    return { fileName: file.name, bytes: await readBytes('assrt.net', file.url) }
  },
}

interface OpenSubtitlesSearch {
  data?: Array<{
    attributes?: {
      language?: string
      release?: string
      download_count?: number
      ai_translated?: boolean
      machine_translated?: boolean
      moviehash_match?: boolean
      files?: Array<{ file_id?: number; file_name?: string }>
    }
  }>
}

interface OpenSubtitlesDownload {
  link?: string
  file_name?: string
  remaining?: number
  message?: string
  reset_time_utc?: string
}

async function isExpiredSession(response: Response): Promise<boolean> {
  if (response.status === 401) return true
  return response.status === 500 && /invalid/iu.test(await response.clone().text())
}

function openSubtitlesHeaders(apiKey: string, token?: string): Record<string, string> {
  return {
    'Api-Key': apiKey,
    'User-Agent': USER_AGENT,
    Accept: 'application/json',
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }
}

async function openSubtitlesError(response: Response): Promise<never> {
  const body = (await response.json().catch(() => ({}))) as OpenSubtitlesDownload & { errors?: string[] }
  const message = body.message ?? body.errors?.join(' ') ?? `HTTP ${response.status}`
  if (response.status === 406 || response.status === 429) {
    throw new SubtitleQuotaError(`OpenSubtitles: ${message}`, body.reset_time_utc ?? null)
  }
  if (response.status === 401 || response.status === 403) {
    throw new SubtitleCredentialsRejectedError(`OpenSubtitles refused the API key or account: ${message}`)
  }
  throw new ResourceUpstreamError(`OpenSubtitles answered ${message}.`)
}

export function openSubtitlesSearchUrl(query: SubtitleQuery): string {
  const params: Record<string, string> = { languages: 'en,zh-cn,zh-tw' }
  if (query.kind === 'episode') {
    params.parent_tmdb_id = String(query.tmdbId)
    if (query.seasonNumber !== null) params.season_number = String(query.seasonNumber)
    if (query.episodeNumber !== null) params.episode_number = String(query.episodeNumber)
  } else {
    params.tmdb_id = String(query.tmdbId)
  }
  const search = Object.keys(params)
    .sort()
    .map((key) => `${key}=${encodeURIComponent(params[key])}`)
    .join('&')
  return `${OPENSUBTITLES_BASE}/subtitles?${search}`
}

function createOpenSubtitlesProvider(): SubtitleProvider {
  const sessions = new Map<string, Promise<{ token: string; base: string }>>()
  const sessionKey = (credentials: SubtitleSourceCredentials) =>
    `${credentials.apiKey}:${credentials.username}:${credentials.password}`
  const signIn = (credentials: SubtitleSourceCredentials) => {
    const key = sessionKey(credentials)
    let session = sessions.get(key)
    if (!session) {
      session = (async () => {
        const response = await call('OpenSubtitles', `${OPENSUBTITLES_BASE}/login`, {
          method: 'POST',
          headers: openSubtitlesHeaders(credentials.apiKey),
          body: JSON.stringify({ username: credentials.username, password: credentials.password }),
        })
        if (!response.ok) return openSubtitlesError(response)
        const body = (await response.json()) as { token?: string; base_url?: string }
        if (!body.token) throw new ResourceUpstreamError('OpenSubtitles signed in without a token.')
        return { token: body.token, base: body.base_url ? `https://${body.base_url}/api/v1` : OPENSUBTITLES_BASE }
      })()
      sessions.set(key, session)
      session.catch(() => sessions.delete(key))
    }
    return session
  }
  const forget = (credentials: SubtitleSourceCredentials) => {
    sessions.delete(sessionKey(credentials))
  }

  const downloadWith = async (credentials: SubtitleSourceCredentials, candidate: SubtitleCandidate) => {
    const session = await signIn(credentials)
    return call('OpenSubtitles', `${session.base}/download`, {
      method: 'POST',
      headers: openSubtitlesHeaders(credentials.apiKey, session.token),
      body: JSON.stringify({ file_id: Number(candidate.ref) }),
    })
  }

  return {
    async verify(credentials) {
      forget(credentials)
      await signIn(credentials)
    },

    async search(credentials, query) {
      const response = await call('OpenSubtitles', openSubtitlesSearchUrl(query), {
        headers: openSubtitlesHeaders(credentials.apiKey),
      })
      if (!response.ok) return openSubtitlesError(response)
      const body = (await response.json()) as OpenSubtitlesSearch
      return (body.data ?? []).flatMap((item): SubtitleCandidate[] => {
        const attributes = item.attributes
        const file = attributes?.files?.[0]
        const language = attributes?.language ? subtitleLanguageOf(attributes.language) : null
        if (!attributes || !file?.file_id || !language) return []
        const release = attributes.release ?? file.file_name ?? null
        return [
          {
            source: 'opensubtitles',
            ref: String(file.file_id),
            episodeTag: null,
            language,
            bilingual: language !== 'en' && /双语|chs[&+._-]?eng|简英|繁英|bilingual|dual/i.test(release ?? ''),
            releaseName: release,
            exactMatch: Boolean(attributes.moviehash_match),
            downloads: attributes.download_count ?? 0,
            machineTranslated: Boolean(attributes.ai_translated || attributes.machine_translated),
          },
        ]
      })
    },

    async download(credentials, candidate) {
      if (!credentials.username || !credentials.password) {
        throw new ResourceUpstreamError('OpenSubtitles needs an account to download subtitles.')
      }
      let response = await downloadWith(credentials, candidate)
      if (await isExpiredSession(response)) {
        forget(credentials)
        response = await downloadWith(credentials, candidate)
      }
      if (!response.ok) return openSubtitlesError(response)
      const body = (await response.json()) as OpenSubtitlesDownload
      if (!body.link) throw new ResourceUpstreamError('OpenSubtitles gave no download link.')
      return { fileName: body.file_name ?? `${candidate.ref}.srt`, bytes: await readBytes('OpenSubtitles', body.link) }
    },
  }
}

export function createSubtitleProviders(): Record<SubtitleSourceId, SubtitleProvider> {
  return { assrt: assrtProvider, opensubtitles: createOpenSubtitlesProvider() }
}
