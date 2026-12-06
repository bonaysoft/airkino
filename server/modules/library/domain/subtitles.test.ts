import { describe, expect, it } from 'vitest'
import { canConvertToWebVtt, toWebVtt } from './subtitles'

describe('subtitles as WebVTT', () => {
  it('serves SubRip, WebVTT and ASS as WebVTT [spec: playback/subtitles-as-webvtt]', () => {
    expect(['srt', 'VTT', 'ass', 'ssa'].every(canConvertToWebVtt)).toBe(true)
    expect(canConvertToWebVtt('sup')).toBe(false)

    expect(toWebVtt('﻿1\r\n00:00:01,000 --> 00:00:02,500\r\nHello\r\n', 'srt')).toBe(
      'WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.500\nHello\n',
    )
    expect(toWebVtt('WEBVTT\n\n00:01.000 --> 00:02.000\nHi', 'vtt')).toBe('WEBVTT\n\n00:01.000 --> 00:02.000\nHi')
    expect(toWebVtt('00:01.000 --> 00:02.000\nHi', 'vtt')).toBe('WEBVTT\n\n00:01.000 --> 00:02.000\nHi')

    const ass = [
      '[Script Info]',
      'Title: Example',
      '[V4+ Styles]',
      'Format: Name, Fontname',
      '[Events]',
      'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
      'Comment: 0,0:00:00.00,0:00:01.00,Default,,0,0,0,,ignored',
      'Dialogue: 0,0:00:01.50,0:00:03.20,Default,,0,0,0,,{\\an8}Hello, world\\Nsecond\\hline',
      'Dialogue: 0,bad,0:00:04.00,Default,,0,0,0,,dropped',
      'Dialogue: 0,0:00:05.00,0:00:06.00,Default,,0,0,0,,{\\i1}{\\i0}',
    ].join('\n')
    expect(toWebVtt(ass, 'ass')).toBe('WEBVTT\n\n00:00:01.500 --> 00:00:03.200\nHello, world\nsecond line\n')
    // Dialogue before a Format line has no fields to read.
    expect(toWebVtt('[Events]\nDialogue: 0,0:00:01.00,0:00:02.00,x', 'ssa')).toBe('WEBVTT\n\n\n')
  })
})
