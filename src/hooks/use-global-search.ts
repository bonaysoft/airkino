import { type SearchGroup, type SearchSuccess, searchGroupsFor } from '@shared/global-search'
import { experimental_streamedQuery, useQuery } from '@tanstack/react-query'
import { streamSearch } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'

/** Keep one stream active while the palette changes the visible group. */
export function useGlobalSearch(query: string, language: string, scope: 'all' | 'pick') {
  const requested = searchGroupsFor(scope)
  const search = useQuery({
    queryKey: queryKeys.globalSearch(scope, query, language),
    queryFn: experimental_streamedQuery({ streamFn: ({ signal }) => streamSearch(query, scope, language, signal) }),
    enabled: query.length > 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })

  function findResult<G extends SearchGroup>(name: G) {
    return search.data?.find(
      (line): line is Extract<SearchSuccess, { group: G }> => line.group === name && 'items' in line,
    )
  }

  function group<T>(name: SearchGroup, result?: { items: T[]; count: number }) {
    const seen = search.data?.some((line) => line.group === name)
    const failed = requested.includes(name) && !result && Boolean(seen || search.isError)
    return {
      items: result?.items ?? [],
      count: failed ? 0 : result?.count,
      pending: requested.includes(name) && query.length > 0 && !seen && !search.isError,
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
