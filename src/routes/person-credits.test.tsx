import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { beforeEach, describe, expect, it } from 'vitest'
import { server } from '@/test/msw'
import { renderApp } from '@/test/render-app'

function title(id: number, name: string, year: string, kind: 'movie' | 'tv' = 'movie') {
  return {
    id,
    kind,
    title: name,
    originalTitle: name,
    overview: '',
    posterUrl: null,
    backdropUrl: null,
    releaseYear: year,
    rating: 7.5,
    genres: [],
  }
}

const credits = [
  { kind: 'cast', role: 'Himself', media: title(1, 'Cameo', '2019') },
  { kind: 'cast', role: 'Narrator', media: title(2, 'Documentary', '2023', 'tv') },
  { kind: 'crew', role: 'Director', media: title(10, 'Arrival', '2016') },
  { kind: 'crew', role: 'Director', media: title(11, 'Dune: Part Two', '2024') },
  { kind: 'crew', role: 'Director', media: title(12, 'Sicario', '2015') },
]

beforeEach(() => {
  server.use(
    http.get('/api/catalog/people/137427', ({ request }) => {
      const include = new URL(request.url).searchParams.get('include')
      return HttpResponse.json({
        id: 137427,
        name: 'Denis Villeneuve',
        biography: 'A Canadian filmmaker.',
        birthday: '1967-10-03',
        deathday: null,
        placeOfBirth: 'Quebec, Canada',
        knownForDepartment: 'Directing',
        portraitUrl: null,
        ...(include === 'credits' ? { credits } : {}),
      })
    }),
    http.get('/api/catalog/people/137427/credits', () => {
      throw new Error('The person page should not request /credits separately.')
    }),
    http.get('/api/availability', ({ request }) => {
      const keys = new URL(request.url).searchParams.get('mediaKeys')?.split(',') ?? []
      const held = new Set(['tmdb:movie:11', 'tmdb:tv:2'])
      return HttpResponse.json({
        items: keys.map((mediaKey) => ({
          mediaKey,
          kind: mediaKey.includes(':tv:') ? 'tv' : 'movie',
          state: held.has(mediaKey) ? 'available' : 'none',
          versions: [],
          seasons: [],
          downloads: [],
          requests: [],
        })),
      })
    }),
  )
})

function posterTitles(): string[] {
  const grid = screen.getByRole('region', { name: /^(Directed|Acted)$/ })
  return within(grid)
    .getAllByRole('link')
    .map((link) => link.querySelector('b')?.textContent ?? '')
}

describe('person page', () => {
  it('separates directing from acting and counts what the library holds [spec: people/roles]', async () => {
    const { router } = renderApp('/people/137427')
    expect(await screen.findByRole('heading', { level: 1, name: 'Denis Villeneuve' })).toBeInTheDocument()
    expect(screen.getByText('Director')).toBeInTheDocument()
    expect(screen.getByText('Born 1967')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByText('In your library').nextElementSibling).toHaveTextContent('2'))
    expect(screen.getByText('Directed', { selector: 'dt' }).nextElementSibling).toHaveTextContent('3')
    expect(screen.getByText('Acted in').nextElementSibling).toHaveTextContent('2')

    // Known for directing, the page opens on what they directed, newest first.
    const tabs = screen.getByRole('group', { name: 'Credits' })
    expect(within(tabs).getByRole('button', { name: /^Directed/ })).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(posterTitles()).toEqual(['Dune: Part Two', 'Arrival', 'Sicario']))

    fireEvent.click(within(tabs).getByRole('button', { name: /^Acted/ }))
    await waitFor(() => expect(posterTitles()).toEqual(['Documentary', 'Cameo']))
    expect(screen.getByRole('region', { name: 'Acted' })).toHaveTextContent('Narrator')
    expect(router.state.location.search).toBe('?tab=acted')
  })

  it('shows only what is in the library [spec: people/only-in-library]', async () => {
    renderApp('/people/137427')
    await screen.findByRole('heading', { level: 1, name: 'Denis Villeneuve' })
    fireEvent.click(await screen.findByRole('button', { name: 'Only in my library' }))
    await waitFor(() => expect(posterTitles()).toEqual(['Dune: Part Two']))

    fireEvent.click(within(screen.getByRole('group', { name: 'Credits' })).getByRole('button', { name: /^Acted/ }))
    await waitFor(() => expect(posterTitles()).toEqual(['Documentary']))
  })
})
