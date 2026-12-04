import { vi } from 'vitest'

export const AIRMETA = 'https://metadata.airkino.test'

/**
 * A fake DaoSearch describing one 起点 novel and a fake AirMeta serving its chapter directory, both
 * of which the test moves on. `reads` records what AirMeta was asked for.
 */
export function fakeNovelSources(id: string) {
  const state = { status: 'ongoing', chapters: 2 }
  const chapters = () => ({
    chapters: Array.from({ length: state.chapters }, (_, index) => ({
      id: `c${index + 1}`,
      title: `第${index + 1}章`,
    })),
  })
  const reads: string[] = []
  const answer = (path: string) => {
    reads.push(path)
    return path === `/v1/qidian/novels/${id}/chapters` ? chapters() : null
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input instanceof Request ? input.url : input))
      if (url.href === `https://daosearch.io/api/v1/books/qidian/${id}`) {
        return Response.json({
          data: {
            source: 'qidian',
            source_book_id: id,
            url: `https://daosearch.io/books/qidian/${id}`,
            title: { zh: '诡秘之主', en: 'Lord of Mysteries' },
            author: { zh: '爱潜水的乌贼', en: null },
            status: state.status,
          },
        })
      }
      if (url.origin !== AIRMETA) return Response.json({ ok: true })
      if (url.pathname === '/v1/providers') return Response.json({ providers: [{ id: 'qidian' }, { id: 'jjwxc' }] })
      if (url.pathname === '/v1/batch') {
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
