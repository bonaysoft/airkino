import type { SubtitleLanguage, SubtitlePreferences } from '@shared/types/library'

export interface Cue {
  start: number
  end: number
  text: string
}

const SRT_TIME = /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/
const SRT_LINE = /^\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})/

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

export interface SyncFit {
  scale: number
  offsetMs: number
}

const FRAME_RATE_SCALES = [1, 25 / 23.976, 23.976 / 25, 24 / 23.976, 23.976 / 24, 25 / 24, 24 / 25]
const BIN_MS = 250
const MAX_SHIFT_MS = 90_000
const MIN_OVERLAP = 0.55

export function fitSubtitleTimings(
  cues: readonly Cue[],
  reference: readonly Cue[] | null,
  runtimeMs: number | null,
): SyncFit | null {
  if (cues.length < 10) return null
  if (reference && reference.length >= 10) return fitToReference(cues, reference)
  if (!runtimeMs) return null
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

export interface SubtitleCandidateInfo {
  language: SubtitleLanguage
  bilingual: boolean
  releaseName: string | null
  exactMatch: boolean
  downloads: number
  machineTranslated: boolean
}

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

export function subtitleLanguageOf(tag: string): SubtitleLanguage | null {
  const value = tag.toLowerCase()
  if (['zh-cn', 'zh-hans', 'chs', 'zh', 'chi', 'zho', 'sc', 'langchs'].includes(value)) return 'zh-Hans'
  if (['zh-tw', 'zh-hk', 'zh-hant', 'cht', 'tc', 'langcht', 'ze'].includes(value)) return 'zh-Hant'
  if (['en', 'eng', 'en-us', 'en-gb', 'langeng'].includes(value)) return 'en'
  return null
}

const EMBEDDED_CHINESE = [
  /(?:^|[^a-z])(?:chs|cht|chi|chinese)(?:[^a-z]|$)/i,
  /简繁|简中|繁中|简体|繁体|简英|繁英|中字|中英|双语|内封|内嵌|官中|国配/,
  /(?:^|[^a-z])(?:gb|big5)(?:[^a-z]|$)/i,
]

export function releaseCarriesChinese(name: string): boolean {
  return EMBEDDED_CHINESE.some((pattern) => pattern.test(name))
}

export const CHINESE_SUBTITLE_LANGUAGES = ['chi', 'zho', 'zh', 'zh-Hans', 'zh-Hant'] as const

export function isChineseSubtitle(language: string, displayTitle: string): boolean {
  const chinese = CHINESE_SUBTITLE_LANGUAGES as readonly string[]
  return (
    chinese.includes(language) || chinese.includes(language.toLowerCase()) || /中文|简体|繁體|繁体/.test(displayTitle)
  )
}

const DAY_MS = 24 * 60 * 60 * 1000
const RETRY_INTERVAL_MS = { daily: DAY_MS, weekly: 7 * DAY_MS } as const

export function nextSubtitleSearch(
  preferences: Pick<SubtitlePreferences, 'retryInterval' | 'retryDays'>,
  firstSearchedAt: number,
  now: number,
): number | null {
  const next = now + RETRY_INTERVAL_MS[preferences.retryInterval]
  if (preferences.retryDays === 0) return next
  return next <= firstSearchedAt + preferences.retryDays * DAY_MS ? next : null
}

export const MAX_STORED_SUBTITLE_BYTES = 16 * 1024 * 1024

export function decodeSubtitleBytes(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2))
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2))
  for (const encoding of ['utf-8', 'gb18030', 'big5']) {
    try {
      return new TextDecoder(encoding, { fatal: true }).decode(bytes).replace(/^﻿/, '')
    } catch {}
  }
  return new TextDecoder('utf-8').decode(bytes)
}

export function subtitleFormatOf(fileName: string): 'srt' | 'vtt' | 'ass' | 'ssa' | null {
  const extension = fileName.toLowerCase().match(/\.([a-z0-9]+)(?:$|\?)/)?.[1]
  return extension === 'srt' || extension === 'vtt' || extension === 'ass' || extension === 'ssa' ? extension : null
}

export function fetchedSubtitleLabel(language: SubtitleLanguage, bilingual: boolean, machine: boolean): string {
  const name = language === 'zh-Hans' ? '简体中文' : language === 'zh-Hant' ? '繁體中文' : 'English'
  const label = bilingual ? `${name} / English` : name
  return machine ? `${label}（机翻）` : label
}

export const FETCHED_SUBTITLE_STORAGE_ID = 'fetched-subtitles'
