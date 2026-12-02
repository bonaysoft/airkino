import { afterEach, describe, expect, it, vi } from 'vitest'
import { openAiCompatibleTranslator, parseLines } from './subtitle-translator'

afterEach(() => vi.unstubAllGlobals())

const config = { baseUrl: 'https://llm.test/v1/', apiKey: 'sk-test', model: 'gpt-4o-mini' }

describe('machine translation of subtitles', () => {
  it('translates in batches through an OpenAI-compatible chat API', async () => {
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> }
      const lines = JSON.parse(body.messages[1].content) as string[]
      return Response.json({
        choices: [{ message: { content: `\`\`\`json\n${JSON.stringify(lines.map((line) => `译:${line}`))}\n\`\`\`` } }],
      })
    })
    vi.stubGlobal('fetch', fetch)
    const lines = Array.from({ length: 75 }, (_, index) => `line ${index}`)
    const out = await openAiCompatibleTranslator.translate(config, lines, 'zh-Hans')
    expect(out).toHaveLength(75)
    expect(out[74]).toBe('译:line 74')
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch.mock.calls[0][0]).toBe('https://llm.test/v1/chat/completions')
    expect(fetch.mock.calls[0][1]?.headers).toMatchObject({ Authorization: 'Bearer sk-test' })
    expect(String(fetch.mock.calls[0][1]?.body)).toContain('Simplified Chinese')
  })

  it('refuses an answer that does not line up, and says why the API failed', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ choices: [{ message: { content: '["only one"]' } }] }))
    await expect(openAiCompatibleTranslator.translate(config, ['a', 'b'], 'zh-Hant')).rejects.toThrow(
      'one line for each subtitle line',
    )
    vi.stubGlobal('fetch', async () => Response.json({ error: { message: 'Incorrect API key' } }, { status: 401 }))
    await expect(openAiCompatibleTranslator.translate(config, ['a'], 'zh-Hans')).rejects.toThrow('Incorrect API key')
    vi.stubGlobal('fetch', async () => {
      throw new Error('connection refused')
    })
    await expect(openAiCompatibleTranslator.translate(config, ['a'], 'zh-Hans')).rejects.toThrow('did not answer')
  })

  it('reads the JSON array out of a model answer', () => {
    expect(parseLines('Sure: ["一", 2]')).toEqual(['一', '2'])
    expect(parseLines('no array')).toBeNull()
    expect(parseLines('[broken')).toBeNull()
    expect(parseLines('[1, }')).toBeNull()
  })
})
