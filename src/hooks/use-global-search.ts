import type { SearchGroup, SearchLine, SearchScope, SearchSuccess } from '@shared/global-search'
import { experimental_streamedQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { streamSearch } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'

/** Each group gets its own rows and status from one scope's stream. */
export function useGlobalSearch(query: string, language: string, scope: SearchScope) {
  const client = useQueryClient()
  const search = useQuery({
    queryKey: queryKeys.globalSearch(scope, query, language),
    queryFn: experimental_streamedQuery({ streamFn: ({ signal }) => streamSearch(query, scope, language, signal) }),
    enabled: query.length > 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  const overview = client.getQueryData<SearchLine[]>(queryKeys.globalSearch('all', query, language))

  function findResult<G extends SearchGroup>(name: G, lines = search.data) {
    return lines?.find((line): line is Extract<SearchSuccess, { group: G }> => line.group === name && 'items' in line)
  }

  function group<T>(name: SearchGroup, result?: { items: T[]; count: number }) {
    const requested = scope === 'all' || scope === name
    const seen = search.data?.some((line) => line.group === name)
    const overviewCount = overview && findResult(name, overview)?.count
    const failed = requested && !result && Boolean(seen || search.isError)
    return {
      items: result?.items ?? [],
      count: failed ? 0 : (result?.count ?? overviewCount),
      overviewCount,
      pending: requested && query.length > 0 && !seen && !search.isError,
      failed,
    }
  }

  return {
    media: group('media', findResult('media')),
    people: group('people', findResult('people')),
    music: group('music', findResult('music')),
    artists: group('artists', findResult('artists')),
    songs: group('songs', findResult('songs')),
    books: group('books', findResult('books')),
    novels: group('novels', findResult('novels')),
  }
}
