// Fulfilment rules: how a request's release is chosen (IA G12, Indexing → Rules).
// The rules are instance-wide, one paragraph per media kind. The picker is pure so the
// server fulfils with it and the Rules tab previews with it, against the same releases.

import { z } from 'zod'
import { normalizeReleaseText } from './indexer-search'
import { analyzeIndexerRelease } from './release-analysis'
import { releaseCoversSeason } from './release-season'
import type { IndexerSearchItem } from './types/acquisition'
import type { RejectionReason } from './types/requests'

/** Video quality tiers, best first. */
export const VIDEO_TIERS = ['2160p-hdr', '2160p', '1080p', '720p'] as const
export type VideoTier = (typeof VIDEO_TIERS)[number]

export const RETRY_INTERVALS = ['6h', '1d', '3d', '1w'] as const
export type RetryInterval = (typeof RETRY_INTERVALS)[number]

export const SUBTITLE_PREFERENCES = ['prefer-chinese', 'require-chinese', 'any'] as const
export type SubtitlePreference = (typeof SUBTITLE_PREFERENCES)[number]

export const AUDIO_PREFERENCES = ['original', 'any'] as const
export type AudioPreference = (typeof AUDIO_PREFERENCES)[number]

export const MUSIC_FORMATS = ['flac', 'mp3-320', 'mp3'] as const
export type MusicFormat = (typeof MUSIC_FORMATS)[number]

export const EBOOK_FORMATS = ['epub', 'pdf', 'mobi', 'azw3'] as const
export type EbookFormat = (typeof EBOOK_FORMATS)[number]

export const AUDIOBOOK_FORMATS = ['m4b', 'mp3'] as const
export type AudiobookFormat = (typeof AUDIOBOOK_FORMATS)[number]

export interface VideoRules {
  /** Tried in order: the first tier with an acceptable release wins. */
  tiers: [VideoTier, ...Array<VideoTier | null>]
  /** Within a tier, a release the browser can likely play goes first. */
  preferBrowserPlayable: boolean
  minSeeders: number
  /** Largest acceptable size of one film or one episode; null for no limit. */
  maxSizeGb: number | null
  audio: AudioPreference
  subtitles: SubtitlePreference
  /** Releases whose names contain any of these words are never chosen. */
  excludedWords: string[]
  /** A title in the library is replaced when a release of a higher tier appears, up to the ceiling. */
  upgrade: boolean
  upgradeCeiling: VideoTier
  /** How often a request with no acceptable release is searched again (every kind). */
  retryEvery: RetryInterval
}

export interface MusicRules {
  formats: [MusicFormat, ...Array<MusicFormat | null>]
  minSeeders: number
}

export interface BookRules {
  ebookFormats: [EbookFormat, ...Array<EbookFormat | null>]
  audiobookFormat: AudiobookFormat
}

export interface FulfilmentRules {
  video: VideoRules
  music: MusicRules
  book: BookRules
}

const tiers = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .tuple([z.enum(values)], z.enum(values).nullable())
    .refine((list) => list.length <= values.length, 'Too many entries.')
    .refine((list) => {
      const present = list.filter(Boolean)
      return new Set(present).size === present.length
    }, 'Each entry may appear once.')

/** The fulfilment rules as an administrator saves them and as the instance keeps them. */
export const fulfilmentRulesSchema = z
  .object({
    video: z
      .object({
        tiers: tiers(VIDEO_TIERS),
        preferBrowserPlayable: z.boolean(),
        minSeeders: z.number().int().min(0).max(1000),
        maxSizeGb: z.number().positive().max(1000).nullable(),
        audio: z.enum(AUDIO_PREFERENCES),
        subtitles: z.enum(SUBTITLE_PREFERENCES),
        excludedWords: z.array(z.string().trim().min(1).max(40)).max(30),
        upgrade: z.boolean(),
        upgradeCeiling: z.enum(VIDEO_TIERS),
        retryEvery: z.enum(RETRY_INTERVALS),
      })
      .strict(),
    music: z.object({ formats: tiers(MUSIC_FORMATS), minSeeders: z.number().int().min(0).max(1000) }).strict(),
    book: z.object({ ebookFormats: tiers(EBOOK_FORMATS), audiobookFormat: z.enum(AUDIOBOOK_FORMATS) }).strict(),
  })
  .strict()

export const DEFAULT_FULFILMENT_RULES: FulfilmentRules = {
  video: {
    tiers: ['2160p-hdr', '1080p', '720p'],
    preferBrowserPlayable: true,
    minSeeders: 5,
    maxSizeGb: 8,
    audio: 'original',
    subtitles: 'prefer-chinese',
    excludedWords: ['CAM', 'TS'],
    upgrade: false,
    upgradeCeiling: '2160p-hdr',
    retryEvery: '1d',
  },
  music: { formats: ['flac', 'mp3-320'], minSeeders: 3 },
  book: { ebookFormats: ['epub', 'pdf'], audiobookFormat: 'm4b' },
}

export const RETRY_INTERVAL_MS: Record<RetryInterval, number> = {
  '6h': 6 * 3_600_000,
  '1d': 24 * 3_600_000,
  '3d': 72 * 3_600_000,
  '1w': 168 * 3_600_000,
}

/** What a request asks for, as far as choosing a release goes. */
export interface FulfilmentTarget {
  kind: 'movie' | 'tv' | 'music' | 'book'
  /** For a series: the requested season. */
  seasonNumber?: number | null
  /** For a series: one episode, when only that episode is wanted (following a series). */
  episodeNumber?: number | null
  /** Episodes in the season, to apply the per-episode size limit to a season pack. */
  episodeCount?: number | null
  /** For a book: an ebook (the default) or an audiobook. */
  bookFormat?: 'ebook' | 'audiobook' | null
  /** For a film or series: the title a release must name; without it any release is taken as found. */
  subject?: ReleaseSubject | null
}

/** The film or series a release must be of: what indexers report about it, or its names. */
export interface ReleaseSubject {
  /** Every name it goes by: English first, then the localized and original names. */
  titles: string[]
  /** A film's release year; a release a year off still counts, as regions release on different dates. */
  year: string | null
  imdbId: string | null
  tmdbId: number | null
}

export type { RejectionReason }

export interface ReleaseVerdict {
  release: IndexerSearchItem
  accepted: boolean
  reason: RejectionReason | null
  /** Video: the tier; music and books: the format. */
  grade: string | null
  browserPlayable: boolean
}

export interface ReleasePick {
  release: IndexerSearchItem
  grade: string
  browserPlayable: boolean
}

/** The release the rules choose, or null when none is acceptable. */
export function pickRelease(
  rules: FulfilmentRules,
  target: FulfilmentTarget,
  releases: readonly IndexerSearchItem[],
): ReleasePick | null {
  return rankReleases(rules, target, releases)[0] ?? null
}

/** Every acceptable release, best first. */
export function rankReleases(
  rules: FulfilmentRules,
  target: FulfilmentTarget,
  releases: readonly IndexerSearchItem[],
): ReleasePick[] {
  const order = gradeOrder(rules, target)
  const seen = new Set<string>()
  const accepted: ReleasePick[] = []
  for (const verdict of releases.map((release) => judgeRelease(rules, target, release))) {
    if (!verdict.accepted || !verdict.grade) continue
    const key = releaseIdentity(verdict.release)
    if (seen.has(key)) continue
    seen.add(key)
    accepted.push({ release: verdict.release, grade: verdict.grade, browserPlayable: verdict.browserPlayable })
  }
  const wantChinese =
    target.kind === 'movie' || target.kind === 'tv' ? rules.video.subtitles === 'prefer-chinese' : false
  const preferPlayable = (target.kind === 'movie' || target.kind === 'tv') && rules.video.preferBrowserPlayable
  return accepted.sort(
    (a, b) =>
      order.indexOf(a.grade) - order.indexOf(b.grade) ||
      (preferPlayable ? Number(b.browserPlayable) - Number(a.browserPlayable) : 0) ||
      (wantChinese ? Number(hasChinese(b.release)) - Number(hasChinese(a.release)) : 0) ||
      (b.release.seeders ?? 0) - (a.release.seeders ?? 0) ||
      analyzeIndexerRelease(b.release).score - analyzeIndexerRelease(a.release).score,
  )
}

/** How many releases a search found, and why the rules turned them down, most common reason first. */
export interface RejectionSummary {
  found: number
  rejections: RejectionReason[]
}

/** The reasons the rules turned down `releases`, most common first; null when there were none. */
export function summarizeRejections(
  rules: FulfilmentRules,
  target: FulfilmentTarget,
  releases: readonly IndexerSearchItem[],
): RejectionSummary | null {
  if (releases.length === 0) return null
  const counts = new Map<RejectionReason, number>()
  for (const verdict of releases.map((release) => judgeRelease(rules, target, release))) {
    if (verdict.reason) counts.set(verdict.reason, (counts.get(verdict.reason) ?? 0) + 1)
  }
  const rejections = [...counts].sort((a, b) => b[1] - a[1]).map(([reason]) => reason)
  return { found: releases.length, rejections }
}

/** Whether one release passes the rules, and why not when it does not. */
export function judgeRelease(
  rules: FulfilmentRules,
  target: FulfilmentTarget,
  release: IndexerSearchItem,
): ReleaseVerdict {
  const verdict = (reason: RejectionReason | null, grade: string | null, browserPlayable = false): ReleaseVerdict => ({
    release,
    accepted: reason === null,
    reason,
    grade,
    browserPlayable,
  })
  if (!releaseMagnet(release)) return verdict('no-magnet', null)
  if (target.kind === 'music') return judgeMusic(rules.music, release, verdict)
  if (target.kind === 'book') {
    return target.bookFormat === 'audiobook'
      ? judgeAudiobook(release, verdict)
      : judgeBook(rules.book, release, verdict)
  }

  const video = rules.video
  const tier = videoTier(release)
  const playable = isBrowserPlayable(release)
  if (target.subject && !releaseNamesSubject(release, target.subject, target.kind)) {
    return verdict('wrong-title', tier, playable)
  }
  if (target.kind === 'tv' && target.seasonNumber != null && !fitsSeason(release.title, target)) {
    return verdict('wrong-season', tier, playable)
  }
  if (hasExcludedWord(release.title, video.excludedWords)) return verdict('excluded-word', tier, playable)
  if ((release.seeders ?? 0) < video.minSeeders) return verdict('too-few-seeders', tier, playable)
  if (video.maxSizeGb !== null && release.size !== null) {
    // A season pack holds every episode, also when only one of them is wanted.
    const episodes = target.kind === 'tv' && isSeasonPack(release.title) ? target.episodeCount : 1
    if (release.size / Math.max(1, episodes ?? 1) > video.maxSizeGb * 1024 ** 3) {
      return verdict('too-large', tier, playable)
    }
  }
  if (!tier || !video.tiers.includes(tier)) return verdict('tier-not-wanted', tier, playable)
  if (video.audio === 'original' && isDubbed(release.title)) return verdict('dubbed', tier, playable)
  if (video.subtitles === 'require-chinese' && !hasChinese(release))
    return verdict('no-chinese-subtitles', tier, playable)
  return verdict(null, tier, playable)
}

/**
 * Whether a release is of the film or series: by the IMDb or TMDB id an indexer reports, or
 * else by naming one of its titles (and, for a film, its year or none).
 */
export function releaseNamesSubject(
  release: Pick<IndexerSearchItem, 'title'> & Partial<Pick<IndexerSearchItem, 'imdbId' | 'tmdbId'>>,
  subject: ReleaseSubject,
  kind: FulfilmentTarget['kind'],
): boolean {
  const imdb = Number(/^tt(\d+)$/i.exec(subject.imdbId ?? '')?.[1] ?? 0)
  if (release.imdbId && imdb > 0) return release.imdbId === imdb
  if (release.tmdbId && subject.tmdbId) return release.tmdbId === subject.tmdbId
  const text = matchText(release.title)
  if (!subject.titles.some((title) => namesTitle(text, title))) return false
  if (kind !== 'movie') return true
  if (/(^| )(collection|合集)( |$)/.test(text)) return false
  const wanted = Number(subject.year)
  const years = text.match(/\b(19|20)\d{2}\b/g)
  if (!wanted || !years) return true
  return years.some((year) => Math.abs(Number(year) - wanted) <= 1)
}

/** Release text to compare names in: accents dropped (`Amélie` is `amelie`), words split on anything else. */
function matchText(value: string): string {
  return normalizeReleaseText(value.normalize('NFKD').replace(/[\u0300-\u036f]/g, ''))
}

function namesTitle(text: string, title: string): boolean {
  // Release names often drop a leading article: `Shawshank.Redemption.1994`.
  const name = matchText(title).replace(/^(the|a|an) (?=\S)/, '')
  if (!name) return false
  if (/[\u4e00-\u9fff]/.test(name)) return text.includes(name)
  return ` ${text} `.includes(` ${name} `)
}

/** The tier of a video release, or null for anything below 720p or unknown. */
export function videoTier(release: Pick<IndexerSearchItem, 'title'> & Partial<IndexerSearchItem>): VideoTier | null {
  const analysis = analyzeIndexerRelease(asAnalysisInput(release))
  if (analysis.resolution.id === '2160p') return analysis.hdr && analysis.hdr !== 'SDR' ? '2160p-hdr' : '2160p'
  if (analysis.resolution.id === '1080p') return '1080p'
  if (analysis.resolution.id === '720p') return '720p'
  return null
}

/** Higher is better; -1 for no tier. */
export function videoTierRank(tier: VideoTier | null): number {
  return tier ? VIDEO_TIERS.length - VIDEO_TIERS.indexOf(tier) : -1
}

/**
 * Whether a release of `candidate` tier upgrades a title held at `current`: it is higher and
 * not above the ceiling. A title already at or above the ceiling is never upgraded.
 */
export function isUpgrade(rules: VideoRules, current: VideoTier | null, candidate: string): boolean {
  if (!rules.upgrade) return false
  const ceiling = videoTierRank(rules.upgradeCeiling)
  const have = videoTierRank(current)
  const next = videoTierRank(candidate as VideoTier)
  return have < ceiling && next > have && next <= ceiling
}

/**
 * Whether a browser can most likely play the release without transcoding: H.264 or AV1
 * video with a browser audio codec, not a disc image or a REMUX.
 */
export function isBrowserPlayable(release: Pick<IndexerSearchItem, 'title'> & Partial<IndexerSearchItem>): boolean {
  const analysis = analyzeIndexerRelease(asAnalysisInput(release))
  if (analysis.source.id === 'bdmv' || analysis.source.id === 'remux') return false
  if (analysis.codec !== 'x264' && analysis.codec !== 'AV1') return false
  return !analysis.audio || ['AAC', 'AC3', 'EAC3', 'MP3', 'FLAC'].includes(analysis.audio)
}

/** A magnet for the release, from its magnet URL or its info hash. */
export function releaseMagnet(release: IndexerSearchItem): { uri: string; infoHash: string } | null {
  const fromMagnet = release.magnetUrl ? /xt=urn:btih:([0-9a-f]{40})/i.exec(release.magnetUrl)?.[1] : undefined
  if (fromMagnet && release.magnetUrl) return { uri: release.magnetUrl, infoHash: fromMagnet.toLowerCase() }
  const hash = release.infoHash?.trim()
  if (hash && /^[0-9a-f]{40}$/i.test(hash)) {
    return { uri: `magnet:?xt=urn:btih:${hash.toLowerCase()}`, infoHash: hash.toLowerCase() }
  }
  return null
}

/** A one-line description of what was chosen: `4K HDR · WEB-DL · 14.8 GB · 486 seeders`. */
export function releaseFacts(release: IndexerSearchItem): {
  quality: string | null
  source: string | null
  hdr: string | null
  codec: string | null
  sizeBytes: number | null
  seeders: number | null
  indexer: string
} {
  const analysis = analyzeIndexerRelease(asAnalysisInput(release))
  return {
    quality: analysis.resolution.id === 'other' ? null : analysis.resolution.id,
    source: analysis.source.id === 'unknown' ? null : analysis.source.label,
    hdr: analysis.hdr && analysis.hdr !== 'SDR' ? analysis.hdr : null,
    codec: analysis.codec,
    sizeBytes: release.size,
    seeders: release.seeders,
    indexer: release.indexer,
  }
}

function judgeMusic(
  rules: MusicRules,
  release: IndexerSearchItem,
  verdict: (reason: RejectionReason | null, grade: string | null) => ReleaseVerdict,
): ReleaseVerdict {
  const format = musicFormat(release.title)
  if ((release.seeders ?? 0) < rules.minSeeders) return verdict('too-few-seeders', format)
  if (!format || !rules.formats.includes(format)) return verdict('format-not-wanted', format)
  return verdict(null, format)
}

function judgeBook(
  rules: BookRules,
  release: IndexerSearchItem,
  verdict: (reason: RejectionReason | null, grade: string | null) => ReleaseVerdict,
): ReleaseVerdict {
  const format = ebookFormat(release.title)
  if (!format || !rules.ebookFormats.includes(format)) return verdict('format-not-wanted', format)
  return verdict(null, format)
}

/** An audiobook in the rules' format, or in the other one when none is: M4B keeps chapters, MP3 plays anywhere. */
function judgeAudiobook(
  release: IndexerSearchItem,
  verdict: (reason: RejectionReason | null, grade: string | null) => ReleaseVerdict,
): ReleaseVerdict {
  const format = audiobookFormat(release.title)
  if (!format) return verdict('format-not-wanted', null)
  return verdict(null, format)
}

function gradeOrder(rules: FulfilmentRules, target: FulfilmentTarget): string[] {
  if (target.kind === 'music') return rules.music.formats.filter(Boolean) as string[]
  if (target.kind === 'book' && target.bookFormat === 'audiobook') {
    return [rules.book.audiobookFormat, ...AUDIOBOOK_FORMATS.filter((format) => format !== rules.book.audiobookFormat)]
  }
  if (target.kind === 'book') return rules.book.ebookFormats.filter(Boolean) as string[]
  return rules.video.tiers.filter(Boolean) as string[]
}

export function musicFormat(title: string): MusicFormat | null {
  const text = title.toUpperCase()
  if (/\bFLAC\b|\bALAC\b|LOSSLESS|无损/.test(text)) return 'flac'
  if (/\b320\s?(K|KBPS)\b|MP3[ ._-]?320/.test(text)) return 'mp3-320'
  if (/\bMP3\b/.test(text)) return 'mp3'
  return null
}

/** The audiobook format a release names: M4B, or MP3 (also an MP3 release that only says `audiobook`). */
export function audiobookFormat(title: string): AudiobookFormat | null {
  const text = title.toLowerCase()
  if (/\bm4b\b/.test(text)) return 'm4b'
  if (/\bmp3\b/.test(text)) return 'mp3'
  if (/audio\s?book|有声书|有聲書/.test(text) && !/\b(epub|pdf|mobi|azw3)\b/.test(text)) return 'mp3'
  return null
}

export function ebookFormat(title: string): EbookFormat | null {
  const text = title.toLowerCase()
  for (const format of EBOOK_FORMATS) if (new RegExp(`\\b${format}\\b`).test(text)) return format
  return null
}

function fitsSeason(title: string, target: FulfilmentTarget): boolean {
  const season = target.seasonNumber ?? 0
  if (target.episodeNumber) {
    const match = /S(\d{1,2})E(\d{1,3})/i.exec(title)
    if (match) return Number(match[1]) === season && Number(match[2]) === target.episodeNumber
  }
  return releaseCoversSeason(title, season)
}

function isSeasonPack(title: string): boolean {
  return !/S\d{1,2}E\d{1,3}/i.test(title)
}

function hasExcludedWord(title: string, words: readonly string[]): boolean {
  const tokens = title.toUpperCase().split(/[^A-Z0-9一-鿿]+/)
  return words.some((word) => {
    const wanted = word.trim().toUpperCase()
    if (!wanted) return false
    return /^[A-Z0-9]+$/.test(wanted) ? tokens.includes(wanted) : title.toUpperCase().includes(wanted)
  })
}

function isDubbed(title: string): boolean {
  return /\bDUBBED\b|\bDUB\b|国语配音|国配|中配|配音版/i.test(title)
}

function hasChinese(release: IndexerSearchItem): boolean {
  const analysis = analyzeIndexerRelease(asAnalysisInput(release))
  return (
    analysis.subtitles.includes('CHS') ||
    analysis.subtitles.includes('CHT') ||
    /中字|中文字幕|简繁|双语|简中|繁中|\bCHS\b|\bCHT\b/i.test(release.title)
  )
}

function releaseIdentity(release: IndexerSearchItem): string {
  return releaseMagnet(release)?.infoHash ?? release.id
}

function asAnalysisInput(release: Pick<IndexerSearchItem, 'title'> & Partial<IndexerSearchItem>) {
  return {
    title: release.title,
    fileName: release.fileName ?? null,
    categories: release.categories ?? [],
    indexerFlags: release.indexerFlags ?? [],
    seeders: release.seeders ?? null,
    publishDate: release.publishDate ?? null,
    size: release.size ?? null,
    imdbId: release.imdbId ?? null,
    tmdbId: release.tmdbId ?? null,
    tvdbId: release.tvdbId ?? null,
  }
}
