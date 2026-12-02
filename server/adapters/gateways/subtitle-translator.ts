import type { SubtitleTranslator } from '@server/usecases/ports'
import { ResourceUpstreamError } from '@server/usecases/resource-errors'

/** Lines per request: small enough for any model's output limit, few enough requests for a film. */
const BATCH = 60
const TIMEOUT_MS = 90_000

const TARGET_NAMES = { 'zh-Hans': 'Simplified Chinese', 'zh-Hant': 'Traditional Chinese' } as const

interface ChatCompletion {
  choices?: Array<{ message?: { content?: string } }>
  error?: { message?: string }
}

/**
 * Translates subtitle lines through an OpenAI-compatible chat completions API, a batch at a
 * time. Each batch goes as a JSON array and must come back as one of the same length.
 */
export const openAiCompatibleTranslator: SubtitleTranslator = {
  async translate(config, lines, target) {
    const out: string[] = []
    for (let start = 0; start < lines.length; start += BATCH) {
      const batch = lines.slice(start, start + BATCH)
      out.push(...(await translateBatch(config, batch, target)))
    }
    return out
  },
}

async function translateBatch(
  config: { baseUrl: string; apiKey: string; model: string },
  lines: readonly string[],
  target: keyof typeof TARGET_NAMES,
): Promise<string[]> {
  const url = `${config.baseUrl.replace(/\/+$/, '')}/chat/completions`
  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: config.model,
        temperature: 0.2,
        messages: [
          {
            role: 'system',
            content: `You translate film and TV subtitles into natural ${TARGET_NAMES[target]}. You get a JSON array of subtitle lines in order. Answer with only a JSON array of the same length, each item the translation of the line at the same position. Keep line breaks inside an item. Do not merge, split, skip or explain lines.`,
          },
          { role: 'user', content: JSON.stringify(lines) },
        ],
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch (error) {
    throw new ResourceUpstreamError(
      `The translation API did not answer: ${error instanceof Error ? error.message : error}`,
    )
  }
  const body = (await response.json().catch(() => ({}))) as ChatCompletion
  if (!response.ok) {
    throw new ResourceUpstreamError(`The translation API answered ${body.error?.message ?? `HTTP ${response.status}`}.`)
  }
  const translated = parseLines(body.choices?.[0]?.message?.content ?? '')
  if (!translated || translated.length !== lines.length) {
    throw new ResourceUpstreamError('The translation API did not return one line for each subtitle line.')
  }
  return translated
}

/** The JSON array in a model's answer, which may come wrapped in a code fence. */
export function parseLines(content: string): string[] | null {
  const start = content.indexOf('[')
  const end = content.lastIndexOf(']')
  if (start < 0 || end <= start) return null
  try {
    const value = JSON.parse(content.slice(start, end + 1)) as unknown
    return Array.isArray(value) ? value.map((item) => String(item ?? '')) : null
  } catch {
    return null
  }
}
