import { vi } from 'vitest'

export const AIRMETA = 'https://metadata.airkino.test'

/** One novel whose status and chapter directory can change between checks. */
export function fakeNovelSources(id: string) {
  const state = { status: 'serializing', chapters: 2 }
  const path = `/v1/novels/qidian/${id}`
  const reads: string[] = []
  const answer = (requestPath: string) => {
    reads.push(requestPath)
    if (requestPath === `${path}/chapters`) {
      return {
        chapters: Array.from({ length: state.chapters }, (_, index) => ({
          id: `c${index + 1}`,
          title: `第${index + 1}章`,
        })),
      }
    }
    if (requestPath !== path) return null
    return {
      platform: 'qidian',
      id,
      title: { zh: '诡秘之主', en: 'Lord of Mysteries' },
      author: { zh: '爱潜水的乌贼', en: null },
      synopsis: { zh: '', en: null },
      coverUrl: null,
      tags: [],
      words: null,
      status: state.status,
      chapterCount: state.chapters,
      updatedAt: null,
      latestChapter: null,
      url: `https://www.qidian.com/book/${id}/`,
      attributionUrl: null,
    }
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input instanceof Request ? input.url : input))
      if (url.origin !== AIRMETA) return Response.json({ ok: true })
      if (url.pathname === '/v1/providers') return Response.json({ providers: [{ id: 'novels' }] })
      if (url.pathname === '/v1/batch') {
        reads.push(url.pathname)
        const { requests } = JSON.parse(String(init?.body)) as { requests: Array<{ path: string }> }
        return Response.json({
          responses: requests.map(({ path }) => {
            const body = answer(path)
            return body ? { status: 200, body } : { status: 404, body: null }
          }),
        })
      }
      const body = answer(url.pathname)
      return body ? Response.json(body) : new Response(null, { status: 404 })
    }),
  )
  return { state, reads }
}
