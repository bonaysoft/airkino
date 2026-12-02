/**
 * Subtitle files as WebVTT, the one format a browser's text tracks read. SubRip and WebVTT keep
 * their cues; ASS/SSA keep each dialogue line's timing and text without its styling.
 */

export const SUBTITLE_FORMATS_AS_VTT = ['srt', 'vtt', 'ass', 'ssa'] as const

export function canConvertToWebVtt(format: string): boolean {
  return (SUBTITLE_FORMATS_AS_VTT as readonly string[]).includes(format.toLowerCase())
}

export function toWebVtt(text: string, format: string): string {
  const body = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  switch (format.toLowerCase()) {
    case 'vtt':
      return body.startsWith('WEBVTT') ? body : `WEBVTT\n\n${body}`
    case 'ass':
    case 'ssa':
      return assToWebVtt(body)
    default:
      return srtToWebVtt(body)
  }
}

function srtToWebVtt(body: string): string {
  // SubRip writes "00:01:02,345"; WebVTT wants "00:01:02.345".
  const cues = body.replace(/(\d{1,2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')
  return `WEBVTT\n\n${cues.trim()}\n`
}

function assToWebVtt(body: string): string {
  const lines = body.split('\n')
  let format: string[] | null = null
  let inEvents = false
  const cues: string[] = []
  for (const line of lines) {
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
    // The text field is last and may itself contain commas.
    const values = trimmed.slice('dialogue:'.length).split(',')
    const fields = values.slice(0, format.length - 1).map((value) => value.trim())
    fields.push(values.slice(format.length - 1).join(','))
    const start = assTime(fields[format.indexOf('start')])
    const end = assTime(fields[format.indexOf('end')])
    const text = (fields[format.indexOf('text')] ?? '')
      .replace(/\{[^}]*\}/g, '')
      .replace(/\\[Nn]/g, '\n')
      .replace(/\\h/g, ' ')
      .trim()
    if (start && end && text) cues.push(`${start} --> ${end}\n${text}`)
  }
  return `WEBVTT\n\n${cues.join('\n\n')}\n`
}

/** "0:01:02.34" (centiseconds) as "00:01:02.340". */
function assTime(value: string | undefined): string | null {
  const match = value?.match(/^(\d+):(\d{2}):(\d{2})[.:](\d{1,3})$/)
  if (!match) return null
  const [, hours, minutes, seconds, fraction] = match
  const millis = fraction.padEnd(3, '0').slice(0, 3)
  return `${hours.padStart(2, '0')}:${minutes}:${seconds}.${millis}`
}
