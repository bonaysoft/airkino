import { SEARCH_PREVIEW_LIMIT, SEARCH_STREAM_TYPE, type SearchGroup, searchGroupsFor } from '@shared/global-search'
import { HttpResponse, http } from 'msw'

export function globalSearchHandler(results: Partial<Record<SearchGroup, unknown[]>>) {
  return http.get('/api/search', ({ request }) => {
    const scope = new URL(request.url).searchParams.get('scope') as SearchGroup | 'all'
    const lines = searchGroupsFor(scope).map((group) => {
      const rows = results[group] ?? []
      const items = scope === 'all' ? rows.slice(0, SEARCH_PREVIEW_LIMIT) : rows
      return JSON.stringify({ group, items, count: rows.length })
    })
    return new HttpResponse(`${lines.join('\n')}\n`, { headers: { 'Content-Type': SEARCH_STREAM_TYPE } })
  })
}
