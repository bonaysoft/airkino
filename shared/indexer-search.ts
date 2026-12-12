import { normalizeTitle } from './media-names'
import { releaseCoversSeason, seasonSearchToken } from './release-season'
import type { DownloadSearchTarget, TorrentFull } from './types/acquisition'
import type { MediaKind } from './types/common'

export interface ReleaseMatchCriteria {
  query: string
  title?: string
  originalTitle?: string
  localizedTitle?: string
  englishTitle?: string | null
  originalLanguage?: string | null
  aliases?: string[]
  year?: string | null
  kind?: MediaKind
  imdbId?: string | null
  tmdbId?: number | null
  tvdbId?: number | null
  seasonNumber?: number | null
}

export interface ResourceDownloadSearchInput {
  mediaKey?: string
  target: DownloadSearchTarget
  query: string
  title?: string
  aliases?: string[]
  creators?: string[]
  year?: string | null
  formats?: string[]
  narrator?: string | null
}

export interface ResourceSearchQuery {
  query: string
  searchType: 'search' | 'audiosearch' | 'booksearch'
  categories?: number[]
}

interface TargetConfig {
  searchType: ResourceSearchQuery['searchType']
  categories: number[]
  categoryTerms: string[]
  formatTerms: string[]
  minimumScore: number
}

const targetConfigs: Record<DownloadSearchTarget, TargetConfig> = {
  music: {
    searchType: 'audiosearch',
    categories: [3000, 3040],
    categoryTerms: ['audio', 'music', 'mp3', 'lossless', 'flac'],
    formatTerms: ['flac', 'mp3', 'aac', 'm4a', 'lossless', 'cd'],
    minimumScore: 65,
  },
  ebook: {
    searchType: 'booksearch',
    categories: [7000, 7020],
    categoryTerms: ['books', 'ebook'],
    formatTerms: ['ebook', 'epub', 'mobi', 'azw3', 'pdf'],
    minimumScore: 65,
  },
  audiobook: {
    searchType: 'audiosearch',
    categories: [3030],
    categoryTerms: ['audio', 'audiobook'],
    formatTerms: ['audiobook', 'm4b', 'm4a', 'mp3'],
    minimumScore: 70,
  },
}

export type ReleaseTitleSearchKind = 'original' | 'localized' | 'english' | 'alternative'

export interface ReleaseTitleSearch extends ReleaseMatchCriteria {
  titleKind: ReleaseTitleSearchKind
}

export function buildTitleSearches(input: ReleaseMatchCriteria): ReleaseTitleSearch[] {
  const candidates: Array<{ title: string | null | undefined; titleKind: ReleaseTitleSearchKind }> = [
    { title: input.originalTitle || input.title, titleKind: 'original' },
    { title: input.englishTitle, titleKind: 'english' },
    { title: input.localizedTitle, titleKind: 'localized' },
    ...(input.aliases ?? []).map((title) => ({ title, titleKind: 'alternative' as const })),
  ]
  const seen = new Set<string>()
  const searches: ReleaseTitleSearch[] = []

  for (const candidate of candidates) {
    const title = candidate.title?.trim()
    if (!title) continue
    const key = title.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    searches.push({
      ...input,
      query: titleSearchQuery(title, input),
      titleKind: candidate.titleKind,
    })
    if (searches.length === 8) break
  }

  return searches.length > 0 ? searches : [{ ...input, titleKind: 'original' }]
}

function titleSearchQuery(title: string, input: ReleaseMatchCriteria): string {
  if (input.seasonNumber != null) return `${title} ${seasonSearchToken(input.seasonNumber)}`
  return [title, input.year].filter(Boolean).join(' ')
}

export function filterExactMediaMatches(items: TorrentFull[], input: ReleaseMatchCriteria): TorrentFull[] {
  const imdbId = parseImdbNumber(input.imdbId ?? undefined)
  const seasonNumber = input.seasonNumber
  return items.filter((item) => {
    if (seasonNumber != null && !releaseCoversSeason(item.title, seasonNumber)) return false
    if (imdbId && item.imdbId === imdbId) return true
    if (input.tmdbId && item.tmdbId === input.tmdbId) return true
    if (input.tvdbId && item.tvdbId === input.tvdbId) return true
    if (item.imdbId || item.tmdbId || item.tvdbId) return false
    return matchesExpectedTitle(item, input)
  })
}

export function getResourceSearchQueries(
  input: ResourceDownloadSearchInput,
  includeCategories: boolean,
): ResourceSearchQuery[] {
  const config = targetConfigs[input.target]
  return buildResourceQueries(input).map((query) => ({
    query,
    searchType: config.searchType,
    categories: includeCategories ? config.categories : undefined,
  }))
}

export function scoreResourceResults(items: TorrentFull[], input: ResourceDownloadSearchInput): TorrentFull[] {
  const scoredItems: Array<{ item: TorrentFull; score: number | null }> = items.map((item) => ({
    item: { ...item, downloadTarget: input.target },
    score: scoreResourceResult(item, input),
  }))
  const scored = scoredItems
    .filter((entry): entry is { item: TorrentFull; score: number } => entry.score !== null)
    .sort((left, right) => right.score - left.score || (right.item.seeders ?? 0) - (left.item.seeders ?? 0))

  return uniqueById(scored.map((entry) => entry.item))
}

export function uniqueById(items: TorrentFull[]): TorrentFull[] {
  const seen = new Set<string>()
  const unique: TorrentFull[] = []
  for (const item of items) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    unique.push(item)
  }
  return unique
}

export function uniqueReleases(items: TorrentFull[]): TorrentFull[] {
  const seen = new Set<string>()
  const unique: TorrentFull[] = []
  for (const item of items) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    unique.push(item)
  }
  return unique
}

export function uniqueStrings(values: Array<string | null | undefined>): string[] {
  const seen = new Set<string>()
  const unique: string[] = []
  for (const value of values) {
    const normalized = value?.trim()
    if (!normalized) continue
    const key = normalized.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(normalized)
  }
  return unique
}

export function normalizeReleaseText(value: string): string {
  return normalizeTitle(
    value
      .normalize('NFKD')
      .toLowerCase()
      .replace(/['']/g, '')
      .replace(/[^a-z0-9\u4e00-\u9fff]+/g, ' '),
  )
}

const PERFORMANCE_MARKER =
  /\b(?:instrumentals?|karaoke|backing\s?tracks?|off\s?vocal|acapp?ella|sing\s?along)\b|伴奏|纯音乐|去人声|卡拉\s?OK/iu
const BOOK_BUNDLE =
  /\b(?:collection|omnibus|box(?:ed)? set|complete works|anthology|(?:[2-9]|\d{2,3}) (?:\w+ ){0,3}(?:books|ebooks|audiobooks|novels)|(?:books|volumes) \d+ (?:to )?\d+)\b|合集|全集|套装|合订本|合辑|文集|作品集/u

export function namesWantedPerformance(title: string, titles: readonly string[]): boolean {
  const marker = PERFORMANCE_MARKER.exec(normalizeReleaseText(title))
  return !marker || titles.some((name) => normalizeReleaseText(name).includes(marker[0]))
}

export function isOtherBookBundle(title: string, titles: readonly string[]): boolean {
  const text = normalizeReleaseText(title)
  const marker = BOOK_BUNDLE.exec(text)
  if (marker && !titles.some((name) => normalizeReleaseText(name).includes(marker[0]))) return true
  const parts = title.split(/[,，、;；+]/u)
  if (parts.length === 1) return false
  const works = parts
    .map(normalizeReleaseText)
    .filter(
      (part) => part && !/^(?:by|read by|narrated by|unabridged|abridged|mp3|m4b|epub|pdf|mobi|azw3|\d+)\b/.test(part),
    )
  if (works.length < 2 || (works.length === 2 && !/[、;；+]/u.test(title))) return false
  return titles.some((name) => {
    const wanted = normalizeReleaseText(name)
    return wanted && works.some((part) => textIncludesPhrase(part, wanted))
  })
}

function buildResourceQueries(input: ResourceDownloadSearchInput): string[] {
  const title = input.title?.trim() || input.query.trim()
  const aliases = uniqueStrings(input.aliases ?? []).slice(0, 2)
  const creators = uniqueStrings(input.creators ?? []).slice(0, 2)
  const formats = uniqueStrings(input.formats ?? []).slice(0, 2)
  const targetTerm = input.target === 'ebook' ? 'ebook' : input.target === 'audiobook' ? 'audiobook' : ''
  const primaryCreator = creators[0]

  return uniqueStrings([
    input.query,
    joinTerms([title, primaryCreator, input.year ?? undefined, formats[0] ?? targetTerm]),
    joinTerms([primaryCreator, title, input.year ?? undefined]),
    ...aliases.map((alias) => joinTerms([alias, primaryCreator, input.year ?? undefined, formats[0] ?? targetTerm])),
    ...formats.map((format) => joinTerms([title, primaryCreator, format])),
    input.narrator ? joinTerms([title, primaryCreator, input.narrator, targetTerm]) : undefined,
  ]).slice(0, 8)
}

function scoreResourceResult(item: TorrentFull, input: ResourceDownloadSearchInput): number | null {
  const config = targetConfigs[input.target]
  const haystack = normalizeReleaseText(
    [item.title, item.fileName, item.categories.join(' ')].filter(Boolean).join(' '),
  )
  const titles = uniqueStrings([input.title || input.query, ...(input.aliases ?? [])])
  if (input.target === 'music' ? !namesWantedPerformance(item.title, titles) : isOtherBookBundle(item.title, titles)) {
    return null
  }
  const titleCandidates = titles.map(normalizeReleaseText)
  const creatorCandidates = uniqueStrings(input.creators ?? []).map(normalizeReleaseText)
  const formatCandidates = uniqueStrings([...(input.formats ?? []), ...config.formatTerms]).map(normalizeReleaseText)

  const titleMatch = titleCandidates.some((title) =>
    matchesTitle(haystack, title, creatorCandidates, input.year ?? undefined),
  )
  if (!titleMatch) return null

  const hasCreatorInput = creatorCandidates.length > 0
  const creatorMatch = !hasCreatorInput || creatorCandidates.some((creator) => textIncludesPhrase(haystack, creator))
  if (!creatorMatch) return null

  const categoryMatch = hasTargetCategory(item, config)
  if (hasCategoryEvidence(item) && !categoryMatch) return null

  let score = 50
  if (categoryMatch) score += 25
  if (hasCreatorInput) score += 20
  if (input.year && haystack.includes(input.year)) score += 8
  if (formatCandidates.some((format) => textIncludesPhrase(haystack, format))) score += 10
  if (input.narrator && textIncludesPhrase(haystack, normalizeReleaseText(input.narrator))) score += 12
  score += Math.min(item.seeders ?? 0, 50) / 10

  return score >= config.minimumScore ? score : null
}

function matchesExpectedTitle(item: TorrentFull, input: ReleaseMatchCriteria): boolean {
  if (input.kind === 'movie' && looksLikeMovieCollection(item.title)) return false

  const expectedTitles = uniqueStrings([
    input.originalTitle,
    input.localizedTitle,
    input.englishTitle,
    input.title,
    ...(input.aliases ?? []),
    stripYear(input.query),
  ])
    .map(normalizeReleaseText)
    .filter(Boolean)
  const releaseTitle = normalizeReleaseText(item.title)
  if (!expectedTitles.some((title) => releaseTitle.includes(title))) return false
  if (!input.year) return true

  return releaseTitle.includes(input.year) || !hasReleaseYear(releaseTitle)
}

function hasCategoryEvidence(item: TorrentFull): boolean {
  return item.categoryIds.length > 0 || item.categories.length > 0
}

function hasTargetCategory(item: TorrentFull, config: TargetConfig): boolean {
  if (item.categoryIds.some((id) => config.categories.includes(id))) return true
  const categoryText = normalizeReleaseText(item.categories.join(' '))
  return config.categoryTerms.some((term) => textIncludesPhrase(categoryText, normalizeReleaseText(term)))
}

function matchesTitle(text: string, title: string, creators: string[], year: string | undefined): boolean {
  const titleTerms = title.split(' ')
  if (titleTerms.length > 1) return textIncludesPhrase(text, title)
  if (creators.some((creator) => textIncludesPhrase(text, `${creator} ${title}`))) return true
  if (year && textIncludesPhrase(text, `${title} ${year}`)) return true
  return creators.length === 0 && textIncludesPhrase(text, title)
}

function looksLikeMovieCollection(value: string): boolean {
  const normalized = normalizeReleaseText(value)
  return normalized.includes('合集') || normalized.includes('collection')
}

function stripYear(value: string): string {
  return value.replace(/\b(19|20)\d{2}\b/g, '').trim()
}

function hasReleaseYear(value: string): boolean {
  return /\b(19|20)\d{2}\b/.test(value)
}

function parseImdbNumber(value: string | undefined): number | null {
  if (!value) return null
  const match = value.match(/^tt(\d+)$/i)
  if (!match) return null
  const parsed = Number(match[1])
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

function joinTerms(values: Array<string | undefined | null>): string {
  return values
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value))
    .join(' ')
}

function textIncludesPhrase(text: string, phrase: string): boolean {
  if (!phrase) return false
  if (!phrase.includes(' ')) return text.split(' ').includes(phrase)
  return text.includes(phrase)
}
