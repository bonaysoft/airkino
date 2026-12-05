import {
  SEARCH_STREAM_TYPE,
  type SearchGroup,
  type SearchScope,
  searchGroupsFor,
  searchQuerySchema,
} from '@shared/global-search'
import { HttpResponse, http } from 'msw'

export function globalSearchHandler(
  results: Partial<Record<SearchGroup, unknown[]>>,
  onSearch?: (scope: SearchScope) => void,
) {
  return http.get('/api/search', ({ request }) => {
    const scope = searchQuerySchema.shape.scope.parse(new URL(request.url).searchParams.get('scope') ?? undefined)
    onSearch?.(scope)
    const lines = searchGroupsFor(scope).map((group) => {
      const rows = results[group] ?? []
      return JSON.stringify({ group, items: rows, count: rows.length })
    })
    return new HttpResponse(`${lines.join('\n')}\n`, { headers: { 'Content-Type': SEARCH_STREAM_TYPE } })
  })
}
