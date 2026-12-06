/**
 * Finding a Chinese subtitle for a library video (IA D10): which candidate to take, how to fit
 * its timings to the version in the library, and when to look again.
 */

import type { SubtitleLanguage, SubtitlePreferences } from '@shared/types/library'

// ─── Cues ───────────────────────────────────────────────────────────────────

export interface Cue {
  /** Milliseconds from the start of the video. */
  start: number
  end: number
  text: string
}

const SRT_TIME = /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/
const SRT_LINE = /^\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})/

/** The cues of a SubRip, WebVTT or ASS/SSA subtitle, in order. */
export function parseCues(text: string, format: string): Cue[] {
  const body = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  const cues = format === 'ass' || format === 'ssa' ? parseAssCues(body) : parseSrtCues(body)
  return cues.sort((a, b) => a.start - b.start)
}

function parseSrtCues(body: string): Cue[] {
  const cues: Cue[] = []
  for (const block of body.split(/\n\s*\n/)) {
    const lines = block.split('\n')
    const index = lines.findIndex((line) => SRT_LINE.test(line))
    if (index < 0) continue
    const match = lines[index].match(SRT_LINE)
    const start = match ? srtMillis(match[1]) : null
    const end = match ? srtMillis(match[2]) : null
    const text = lines
      .slice(index + 1)
      .join('\n')
      .trim()
    if (start !== null && end !== null && text) cues.push({ start, end, text })
  }
  return cues
}

function parseAssCues(body: string): Cue[] {
  const cues: Cue[] = []
  let format: string[] | null = null
  let inEvents = false
  for (const line of body.split('\n')) {
    const trimmed = line.trim()
    if (trimmed.startsWith('[')) {
      inEvents = trimmed.toLowerCase() === '[events]'
      continue
    }
    if (!inEvents) continue
    if (trimmed.toLowerCase().startsWith('format:')) {
      format = trimmed
        .slice('format:'.length)
        .split(',')
        .map((field) => field.trim().toLowerCase())
      continue
    }
    if (!format || !trimmed.toLowerCase().startsWith('dialogue:')) continue
    const values = trimmed.slice('dialogue:'.length).split(',')
    const fields = values.slice(0, format.length - 1).map((value) => value.trim())
    fields.push(values.slice(format.length - 1).join(','))
    const start = assMillis(fields[format.indexOf('start')])
    const end = assMillis(fields[format.indexOf('end')])
    const text = (fields[format.indexOf('text')] ?? '')
      .replace(/\{[^}]*\}/g, '')
      .replace(/\\[Nn]/g, '\n')
      .replace(/\\h/g, ' ')
      .trim()
    if (start !== null && end !== null && text) cues.push({ start, end, text })
  }
  return cues
}

function srtMillis(value: string): number | null {
  const match = value.match(SRT_TIME)
  if (!match) return null
  const [, h, m, s, f] = match
  return ((Number(h) * 60 + Number(m)) * 60 + Number(s)) * 1000 + Number(f.padEnd(3, '0'))
}

function assMillis(value: string | undefined): number | null {
  const match = value?.match(/^(\d+):(\d{2}):(\d{2})[.:](\d{1,3})$/)
  if (!match) return null
  const [, h, m, s, f] = match
  return ((Number(h) * 60 + Number(m)) * 60 + Number(s)) * 1000 + Number(f.padEnd(3, '0').slice(0, 3))
}

/** Cues as a SubRip file. */
export function formatSrt(cues: readonly Cue[]): string {
  return `${cues.map((cue, index) => `${index + 1}\n${srtTime(cue.start)} --> ${srtTime(cue.end)}\n${cue.text}`).join('\n\n')}\n`
}

function srtTime(millis: number): string {
  const ms = Math.max(0, Math.round(millis))
  const h = Math.floor(ms / 3_600_000)
  const m = Math.floor((ms % 3_600_000) / 60_000)
  const s = Math.floor((ms % 60_000) / 1000)
  return `${pad(h)}:${pad(m)}:${pad(s)},${String(ms % 1000).padStart(3, '0')}`
}

function assTime(millis: number): string {
  const cs = Math.max(0, Math.round(millis / 10))
  const h = Math.floor(cs / 360_000)
  const m = Math.floor((cs % 360_000) / 6000)
  const s = Math.floor((cs % 6000) / 100)
  return `${h}:${pad(m)}:${pad(s)}.${pad(cs % 100)}`
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

/**
 * Rewrites every timestamp of a subtitle through `map`, keeping the rest of the file (styles,
 * positions, numbering) as it was.
 */
export function retimeSubtitle(text: string, format: string, map: (millis: number) => number): string {
  if (format === 'ass' || format === 'ssa') {
    return text.replace(
      /^(Dialogue:\s*[^,]*,)([^,]+),([^,]+),/gim,
      (whole, head: string, start: string, end: string) => {
        const from = assMillis(start.trim())
        const to = assMillis(end.trim())
        if (from === null || to === null) return whole
        return `${head}${assTime(map(from))},${assTime(map(to))},`
      },
    )
  }
  const separator = format === 'vtt' ? '.' : ','
  return text.replace(
    /(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})(\s*-->\s*)(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})/g,
    (whole, start: string, arrow: string, end: string) => {
      const from = srtMillis(start)
      const to = srtMillis(end)
      if (from === null || to === null) return whole
      return `${srtTime(map(from)).replace(',', separator)}${arrow}${srtTime(map(to)).replace(',', separator)}`
    },
  )
}

// ─── Fitting the timings to the library's version ───────────────────────────

export interface SyncFit {
  /** Each time is multiplied by scale, then shifted by offsetMs. */
  scale: number
  offsetMs: number
}

/** The frame-rate conversions releases differ by: 23.976 ↔ 24 ↔ 25 fps. */
const FRAME_RATE_SCALES = [1, 25 / 23.976, 23.976 / 25, 24 / 23.976, 23.976 / 24, 25 / 24, 24 / 25]
const BIN_MS = 250
const MAX_SHIFT_MS = 90_000
/** Below this share of speech overlapping the reference, the fit is no better than chance. */
const MIN_OVERLAP = 0.55

/**
 * Fits a subtitle's timings to a reference with the right timings for the library's version: a
 * subtitle released with that version, or one matched to its exact file. Tries the frame-rate
 * conversions and shifts of up to 90 s, and keeps the one where the two subtitles speak at the
 * same moments most. Without a reference, only a frame-rate conversion the video's runtime makes
 * plain is applied. Returns null when no change is needed or none can be told.
 */
export function fitSubtitleTimings(
  cues: readonly Cue[],
  reference: readonly Cue[] | null,
  runtimeMs: number | null,
): SyncFit | null {
  if (cues.length < 10) return null
  if (reference && reference.length >= 10) return fitToReference(cues, reference)
  if (!runtimeMs) return null
  // A subtitle running well past the end of the video was timed for a slower frame rate.
  const last = cues[cues.length - 1].end
  if (last <= runtimeMs * 1.02) return null
  const scale = FRAME_RATE_SCALES.filter((candidate) => candidate < 1).find(
    (candidate) => last * candidate <= runtimeMs * 1.01 && last * candidate >= runtimeMs * 0.85,
  )
  return scale ? { scale, offsetMs: 0 } : null
}

function fitToReference(cues: readonly Cue[], reference: readonly Cue[]): SyncFit | null {
  const span = Math.max(cues[cues.length - 1].end, reference[reference.length - 1].end) * 1.05 + MAX_SHIFT_MS
  const bins = Math.ceil(span / BIN_MS)
  const target = new Uint8Array(bins)
  for (const cue of reference) {
    for (let i = Math.floor(cue.start / BIN_MS); i < Math.min(bins, Math.ceil(cue.end / BIN_MS)); i++) target[i] = 1
  }
  const targetPrefix = new Int32Array(bins + 1)
  for (let i = 0; i < bins; i++) targetPrefix[i + 1] = targetPrefix[i] + target[i]
  let best: { scale: number; shift: number; score: number; speech: number } | null = null
  const maxShift = MAX_SHIFT_MS / BIN_MS
  const spoken = (from: number, to: number) =>
    targetPrefix[Math.min(bins, Math.max(0, to))] - targetPrefix[Math.min(bins, Math.max(0, from))]
  for (const scale of FRAME_RATE_SCALES) {
    // Each cue as the bins it covers; overlapping cues are merged so speech counts once.
    const spans: Array<[number, number]> = []
    for (const cue of cues) {
      const from = Math.floor((cue.start * scale) / BIN_MS)
      const to = Math.ceil((cue.end * scale) / BIN_MS)
      const last = spans[spans.length - 1]
      if (last && from <= last[1]) last[1] = Math.max(last[1], to)
      else spans.push([from, to])
    }
    const speech = spans.reduce((sum, [from, to]) => sum + (to - from), 0)
    if (!speech) continue
    for (let shift = -maxShift; shift <= maxShift; shift++) {
      let score = 0
      for (const [from, to] of spans) score += spoken(from + shift, to + shift)
      // Ties keep the smaller change: no conversion before a conversion, a small shift before a large one.
      const better =
        !best ||
        score > best.score ||
        (score === best.score && scale === best.scale && Math.abs(shift) < Math.abs(best.shift))
      if (better) best = { scale, shift, score, speech }
    }
  }
  if (!best) return null
  if (best.score / best.speech < MIN_OVERLAP) return null
  if (best.scale === 1 && best.shift === 0) return null
  return { scale: best.scale, offsetMs: best.shift * BIN_MS }
}

export function applySyncFit(text: string, format: string, fit: SyncFit): string {
  return retimeSubtitle(text, format, (millis) => Math.max(0, millis * fit.scale + fit.offsetMs))
}

// ─── Choosing among candidates ──────────────────────────────────────────────

export interface SubtitleCandidateInfo {
  language: SubtitleLanguage
  bilingual: boolean
  /** The release the subtitle was timed for, when the site says. */
  releaseName: string | null
  /** The site matched it to this exact file (OpenSubtitles' movie hash). */
  exactMatch: boolean
  downloads: number
  /** Marked by the site or its users as machine translated. */
  machineTranslated: boolean
}

/**
 * Orders candidates best first, dropping the ones the preferences do not want. The preferred
 * Chinese comes first, then the fallback; bilingual first when preferred; then the one timed
 * for the library's own release, then the most downloaded. Machine translations go last.
 */
export function rankChineseCandidates<T extends SubtitleCandidateInfo>(
  candidates: readonly T[],
  preferences: Pick<SubtitlePreferences, 'primaryLanguage' | 'fallbackLanguage' | 'preferBilingual'>,
  fileName: string,
): T[] {
  const languages = [preferences.primaryLanguage, preferences.fallbackLanguage].filter(
    (language): language is 'zh-Hans' | 'zh-Hant' => Boolean(language),
  )
  const scored = candidates
    .filter((candidate) => languages.includes(candidate.language as 'zh-Hans' | 'zh-Hant'))
    .map((candidate) => ({ candidate, key: candidateKey(candidate, languages, preferences.preferBilingual, fileName) }))
  scored.sort((a, b) => {
    for (let i = 0; i < a.key.length; i++) if (a.key[i] !== b.key[i]) return b.key[i] - a.key[i]
    return 0
  })
  return scored.map((entry) => entry.candidate)
}

/** The English candidates, best first: timed for the release first, then the most downloaded. */
export function rankEnglishCandidates<T extends SubtitleCandidateInfo>(
  candidates: readonly T[],
  fileName: string,
): T[] {
  return candidates
    .filter((candidate) => candidate.language === 'en' && !candidate.bilingual)
    .map((candidate) => ({ candidate, key: candidateKey(candidate, ['en' as never], false, fileName) }))
    .sort((a, b) => {
      for (let i = 0; i < a.key.length; i++) if (a.key[i] !== b.key[i]) return b.key[i] - a.key[i]
      return 0
    })
    .map((entry) => entry.candidate)
}

function candidateKey(
  candidate: SubtitleCandidateInfo,
  languages: readonly string[],
  preferBilingual: boolean,
  fileName: string,
): number[] {
  return [
    candidate.machineTranslated ? 0 : 1,
    languages.length - languages.indexOf(candidate.language),
    preferBilingual ? (candidate.bilingual ? 1 : 0) : candidate.bilingual ? 0 : 1,
    candidate.exactMatch ? 1 : 0,
    releaseSimilarity(candidate.releaseName, fileName),
    candidate.downloads,
  ]
}

const RELEASE_NOISE = new Set(['mkv', 'mp4', 'avi', 'srt', 'ass', 'ssa', 'chs', 'cht', 'eng', 'zh', 'en', 'the', 'a'])

/** How much of the library file's release a subtitle's release name shares, 0–100. */
export function releaseSimilarity(releaseName: string | null, fileName: string): number {
  if (!releaseName) return 0
  const tokens = (value: string) =>
    new Set(
      value
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((token) => token.length > 1 && !RELEASE_NOISE.has(token)),
    )
  const file = tokens(fileName)
  if (!file.size) return 0
  const release = tokens(releaseName)
  let shared = 0
  for (const token of file) if (release.has(token)) shared++
  return Math.round((shared / file.size) * 100)
}

/** A subtitle site's language tag as one Airkino looks for, or null. */
export function subtitleLanguageOf(tag: string): SubtitleLanguage | null {
  const value = tag.toLowerCase()
  if (['zh-cn', 'zh-hans', 'chs', 'zh', 'chi', 'zho', 'sc', 'langchs'].includes(value)) return 'zh-Hans'
  if (['zh-tw', 'zh-hk', 'zh-hant', 'cht', 'tc', 'langcht', 'ze'].includes(value)) return 'zh-Hant'
  if (['en', 'eng', 'en-us', 'en-gb', 'langeng'].includes(value)) return 'en'
  return null
}

// ─── Chinese already there ──────────────────────────────────────────────────

const EMBEDDED_CHINESE = [
  /(?:^|[^a-z])(?:chs|cht|chi|chinese)(?:[^a-z]|$)/i,
  /简繁|简中|繁中|简体|繁体|简英|繁英|中字|中英|双语|内封|内嵌|官中|国配/,
  /(?:^|[^a-z])(?:gb|big5)(?:[^a-z]|$)/i,
]

/** Whether a release name says the video carries a Chinese subtitle muxed in. */
export function releaseCarriesChinese(name: string): boolean {
  return EMBEDDED_CHINESE.some((pattern) => pattern.test(name))
}

/** Whether a subtitle stored beside a video (language code and title from its file name) is Chinese. */
export function isChineseSubtitle(language: string, displayTitle: string): boolean {
  return ['chi', 'zho', 'zh'].includes(language.toLowerCase()) || /中文|简体|繁體|繁体/.test(displayTitle)
}

// ─── When to look again ─────────────────────────────────────────────────────

const DAY_MS = 24 * 60 * 60 * 1000
const RETRY_INTERVAL_MS = { daily: DAY_MS, weekly: 7 * DAY_MS } as const

/**
 * When a video still without a Chinese subtitle is looked for next, or null once it has been
 * looked for as long as the preferences say (retryDays 0 looks for good).
 */
export function nextSubtitleSearch(
  preferences: Pick<SubtitlePreferences, 'retryInterval' | 'retryDays'>,
  firstSearchedAt: number,
  now: number,
): number | null {
  const next = now + RETRY_INTERVAL_MS[preferences.retryInterval]
  if (preferences.retryDays === 0) return next
  return next <= firstSearchedAt + preferences.retryDays * DAY_MS ? next : null
}

// ─── Decoding downloaded files ──────────────────────────────────────────────

/**
 * A downloaded subtitle's text. Chinese subtitle sites still serve GBK and Big5 files, and some
 * UTF-16; UTF-8 is tried first and the rest are told apart by which decodes cleanly.
 */
export function decodeSubtitleBytes(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2))
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2))
  for (const encoding of ['utf-8', 'gb18030', 'big5']) {
    try {
      return new TextDecoder(encoding, { fatal: true }).decode(bytes).replace(/^﻿/, '')
    } catch {
      // Not this encoding; try the next.
    }
  }
  return new TextDecoder('utf-8').decode(bytes)
}

/** The subtitle format a file name's extension names, or null for one Airkino cannot serve. */
export function subtitleFormatOf(fileName: string): 'srt' | 'vtt' | 'ass' | 'ssa' | null {
  const extension = fileName.toLowerCase().match(/\.([a-z0-9]+)(?:$|\?)/)?.[1]
  return extension === 'srt' || extension === 'vtt' || extension === 'ass' || extension === 'ssa' ? extension : null
}

/** How a fetched subtitle is labelled in players. */
export function fetchedSubtitleLabel(language: SubtitleLanguage, bilingual: boolean, machine: boolean): string {
  const name = language === 'zh-Hans' ? '简体中文' : language === 'zh-Hant' ? '繁體中文' : 'English'
  const label = bilingual ? `${name} / English` : name
  return machine ? `${label}（机翻）` : label
}

/**
 * The storage id fetched subtitles are listed under in the built-in Jellyfin catalog. No storage
 * has it: their text is in the database, and the media server reads it from there.
 */
export const FETCHED_SUBTITLE_STORAGE_ID = 'airkino-subtitles'
