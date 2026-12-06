import { describe, expect, it } from 'vitest'
import {
  applySyncFit,
  type Cue,
  decodeSubtitleBytes,
  fetchedSubtitleLabel,
  fitSubtitleTimings,
  formatSrt,
  isChineseSubtitle,
  nextSubtitleSearch,
  parseCues,
  rankChineseCandidates,
  rankEnglishCandidates,
  releaseCarriesChinese,
  releaseSimilarity,
  retimeSubtitle,
  type SubtitleCandidateInfo,
  subtitleFormatOf,
  subtitleLanguageOf,
} from './subtitle-search'

const SRT = '1\r\n00:00:01,000 --> 00:00:02,500\r\n你好\r\n\r\n2\r\n00:01:00,000 --> 00:01:03,000\r\n第二行\r\n二\r\n'
const ASS = `[Script Info]
Title: x

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:02.50,Default,,0,0,0,,{\\an8}你好，世界
Dialogue: 0,0:01:00.00,0:01:03.00,Default,,0,0,0,,第二行\\N二
`

/** A dialogue-like pattern: irregular cues over about an hour and a half. */
function dialogue(count = 400): Cue[] {
  const cues: Cue[] = []
  let at = 30_000
  for (let i = 0; i < count; i++) {
    const length = 900 + ((i * 7919) % 2600)
    cues.push({ start: at, end: at + length, text: `line ${i}` })
    at += length + 400 + ((i * 104729) % 9000)
  }
  return cues
}

describe('subtitle cues', () => {
  it('reads SubRip, WebVTT and ASS cues', () => {
    expect(parseCues(SRT, 'srt')).toEqual([
      { start: 1000, end: 2500, text: '你好' },
      { start: 60_000, end: 63_000, text: '第二行\n二' },
    ])
    expect(parseCues(`WEBVTT\n\n00:00:01.000 --> 00:00:02.500\n你好\n`, 'vtt')).toEqual([
      { start: 1000, end: 2500, text: '你好' },
    ])
    expect(parseCues(ASS, 'ass')).toEqual([
      { start: 1000, end: 2500, text: '你好，世界' },
      { start: 60_000, end: 63_000, text: '第二行\n二' },
    ])
  })

  it('writes cues back as SubRip', () => {
    expect(formatSrt([{ start: 3_723_045, end: 3_724_000, text: '一' }])).toBe('1\n01:02:03,045 --> 01:02:04,000\n一\n')
  })

  it('retimes every timestamp and keeps the rest of the file', () => {
    const plus = (ms: number) => ms + 1500
    expect(retimeSubtitle(SRT, 'srt', plus)).toContain('00:00:02,500 --> 00:00:04,000')
    expect(retimeSubtitle('00:00:01.000 --> 00:00:02.000', 'vtt', plus)).toBe('00:00:02.500 --> 00:00:03.500')
    const ass = retimeSubtitle(ASS, 'ass', plus)
    expect(ass).toContain('Dialogue: 0,0:00:02.50,0:00:04.00,Default,,0,0,0,,{\\an8}你好，世界')
    expect(ass).toContain('Title: x')
  })
})

describe('fitting timings to the library version [spec: admin/subtitles-sync]', () => {
  const reference = dialogue()

  it('finds the shift between a subtitle and one timed for the release', () => {
    const late = reference.map((cue) => ({ ...cue, start: cue.start + 4000, end: cue.end + 4000 }))
    expect(fitSubtitleTimings(late, reference, null)).toEqual({ scale: 1, offsetMs: -4000 })
  })

  it('finds a frame-rate conversion together with a shift', () => {
    const scale = 25 / 23.976
    // Timed for a 23.976 fps release, played at 25 fps: every time is 1/scale of the reference.
    const pal = reference.map((cue) => ({
      ...cue,
      start: cue.start / scale - 2000,
      end: cue.end / scale - 2000,
    }))
    const fit = fitSubtitleTimings(pal, reference, null)
    expect(fit?.scale).toBeCloseTo(scale, 6)
    expect(Math.abs((fit?.offsetMs ?? 0) - 2000 * scale)).toBeLessThanOrEqual(500)
    const fixed = parseCues(applySyncFit(formatSrt(pal), 'srt', fit as NonNullable<typeof fit>), 'srt')
    expect(Math.abs(fixed[200].start - reference[200].start)).toBeLessThanOrEqual(300)
  })

  it('leaves a subtitle that already fits, or that matches nothing, alone', () => {
    expect(fitSubtitleTimings(reference, reference, null)).toBeNull()
    const unrelated = dialogue(400).map((cue, index) => ({ ...cue, start: index * 13_000, end: index * 13_000 + 200 }))
    expect(fitSubtitleTimings(unrelated, reference, null)).toBeNull()
    expect(fitSubtitleTimings(reference.slice(0, 5), reference, null)).toBeNull()
  })

  it('without a reference, corrects only a frame-rate mismatch the runtime shows', () => {
    const last = reference[reference.length - 1].end
    const slow = reference.map((cue) => ({ ...cue, start: cue.start * (25 / 23.976), end: cue.end * (25 / 23.976) }))
    expect(fitSubtitleTimings(slow, null, last + 60_000)?.scale).toBeCloseTo(23.976 / 25, 6)
    expect(fitSubtitleTimings(reference, null, last + 60_000)).toBeNull()
    expect(fitSubtitleTimings(slow, null, null)).toBeNull()
  })
})

describe('choosing a subtitle', () => {
  const base: SubtitleCandidateInfo = {
    language: 'zh-Hans',
    bilingual: false,
    releaseName: null,
    exactMatch: false,
    downloads: 0,
    machineTranslated: false,
  }
  const prefs = { primaryLanguage: 'zh-Hans', fallbackLanguage: 'zh-Hant', preferBilingual: true } as const
  const file = 'Dune.Part.Two.2024.2160p.WEB-DL.DDP5.1.Atmos.H.265-FLUX.mkv'

  it('prefers the primary language, bilingual, the same release, then the most downloaded', () => {
    const candidates = [
      { ...base, id: 'hant', language: 'zh-Hant' as const, downloads: 900 },
      { ...base, id: 'hans', downloads: 50 },
      { ...base, id: 'hans-dual', bilingual: true, downloads: 10 },
      { ...base, id: 'hans-release', releaseName: 'Dune.Part.Two.2024.2160p.WEB-DL.DDP5.1.Atmos.H.265-FLUX' },
      { ...base, id: 'machine', bilingual: true, machineTranslated: true, downloads: 9999 },
      { ...base, id: 'english', language: 'en' as const },
    ]
    expect(rankChineseCandidates(candidates, prefs, file).map((item) => item.id)).toEqual([
      'hans-dual',
      'hans-release',
      'hans',
      'hant',
      'machine',
    ])
    expect(
      rankChineseCandidates(candidates, { ...prefs, fallbackLanguage: null, preferBilingual: false }, file).map(
        (item) => item.id,
      ),
    ).toEqual(['hans-release', 'hans', 'hans-dual', 'machine'])
    expect(rankEnglishCandidates(candidates, file).map((item) => item.id)).toEqual(['english'])
  })

  it('measures how much of the release a subtitle was timed for', () => {
    expect(releaseSimilarity('Dune.Part.Two.2024.2160p.WEB-DL.DDP5.1.Atmos.H.265-FLUX', file)).toBe(100)
    expect(releaseSimilarity('Dune.Part.Two.2024.1080p.BluRay.x264-SPARKS', file)).toBeLessThan(60)
    expect(releaseSimilarity(null, file)).toBe(0)
    expect(releaseSimilarity('x', '.mkv')).toBe(0)
  })

  it('reads the sites language tags', () => {
    expect(subtitleLanguageOf('zh-CN')).toBe('zh-Hans')
    expect(subtitleLanguageOf('zh-TW')).toBe('zh-Hant')
    expect(subtitleLanguageOf('en')).toBe('en')
    expect(subtitleLanguageOf('fr')).toBeNull()
  })

  it('tells a Chinese subtitle already there, stored beside the video or muxed into it', () => {
    expect(releaseCarriesChinese('[字幕组] 沙丘2 简繁内封.mkv')).toBe(true)
    expect(releaseCarriesChinese('Dune.Part.Two.2024.1080p.CHS.ENG.mkv')).toBe(true)
    expect(releaseCarriesChinese('Dune.Part.Two.2024.1080p.WEB-DL.mkv')).toBe(false)
    expect(releaseCarriesChinese('Chinatown.1974.1080p.mkv')).toBe(false)
    expect(isChineseSubtitle('chi', '简体中文')).toBe(true)
    expect(isChineseSubtitle('und', '繁體中文')).toBe(true)
    expect(isChineseSubtitle('eng', 'English')).toBe(false)
  })

  it('labels fetched subtitles, marking machine translations', () => {
    expect(fetchedSubtitleLabel('zh-Hans', true, false)).toBe('简体中文 / English')
    expect(fetchedSubtitleLabel('zh-Hant', false, false)).toBe('繁體中文')
    expect(fetchedSubtitleLabel('zh-Hans', false, true)).toBe('简体中文（机翻）')
    expect(fetchedSubtitleLabel('en', false, false)).toBe('English')
  })
})

describe('looking again [spec: admin/subtitles-retry]', () => {
  const day = 24 * 60 * 60 * 1000
  it('looks again after the interval until the last day, or for good', () => {
    const first = Date.UTC(2026, 11, 1)
    expect(nextSubtitleSearch({ retryInterval: 'daily', retryDays: 30 }, first, first)).toBe(first + day)
    expect(nextSubtitleSearch({ retryInterval: 'daily', retryDays: 30 }, first, first + 29 * day)).toBe(
      first + 30 * day,
    )
    expect(nextSubtitleSearch({ retryInterval: 'daily', retryDays: 30 }, first, first + 30 * day)).toBeNull()
    expect(nextSubtitleSearch({ retryInterval: 'weekly', retryDays: 7 }, first, first)).toBe(first + 7 * day)
    expect(nextSubtitleSearch({ retryInterval: 'weekly', retryDays: 0 }, first, first + 400 * day)).toBe(
      first + 407 * day,
    )
  })
})

describe('downloaded files', () => {
  it('decodes UTF-8, UTF-16 and GBK subtitles', () => {
    expect(decodeSubtitleBytes(new TextEncoder().encode('﻿你好'))).toBe('你好')
    expect(decodeSubtitleBytes(new Uint8Array([0xff, 0xfe, 0x60, 0x4f, 0x7d, 0x59]))).toBe('你好')
    expect(decodeSubtitleBytes(new Uint8Array([0xfe, 0xff, 0x4f, 0x60, 0x59, 0x7d]))).toBe('你好')
    // "你好" in GBK.
    expect(decodeSubtitleBytes(new Uint8Array([0xc4, 0xe3, 0xba, 0xc3]))).toBe('你好')
  })

  it('names the formats Airkino serves', () => {
    expect(subtitleFormatOf('Dune.chs.ASS')).toBe('ass')
    expect(subtitleFormatOf('https://x.test/a.srt?_=1')).toBe('srt')
    expect(subtitleFormatOf('Dune.sup')).toBeNull()
    expect(subtitleFormatOf('Dune.rar')).toBeNull()
  })
})
