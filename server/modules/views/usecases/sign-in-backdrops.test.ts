import { createMemoryUserSettings } from '@server/modules/identity/testing'
import { createMemorySiteSettings } from '@server/modules/platform'
import type { MediaKind } from '@shared/types/common'
import type { MediaSearchItem } from '@shared/types/metadata'
import { describe, expect, it } from 'vitest'
import type { Deps } from './deps'
import { listSignInBackdrops } from './sign-in-backdrops'

function item(id: number, backdropUrl: string | null): MediaSearchItem {
  return {
    id,
    kind: id % 2 ? 'movie' : 'tv',
    title: `Title ${id}`,
    originalTitle: `Title ${id}`,
    overview: '',
    posterUrl: null,
    backdropUrl,
    releaseYear: null,
    rating: null,
    genres: [],
  }
}

function depsWith(trending: () => Promise<MediaSearchItem[]>, logos: Record<number, string | null | Error>) {
  const calls: unknown[] = []
  const deps = {
    siteSettings: createMemorySiteSettings(),
    userSettings: createMemoryUserSettings(),
    mediaSourcesRepo: { findEnabled: async () => null },
    metadataCloud: { baseUrl: () => 'https://cloud.airkino.test/tmdb/3', providers: async () => ['tmdb'] },
    mediaProvider: {
      trending: async (source: { language: string }) => {
        calls.push({ trending: source.language })
        return trending()
      },
      details: async (_source: unknown, kind: MediaKind, id: number) => {
        calls.push({ details: `${kind}:${id}` })
        const logo = logos[id]
        if (logo instanceof Error) throw logo
        return { logoUrl: logo ?? null }
      },
    },
  }
  return { deps: deps as never as Deps, calls }
}

describe('sign-in backdrops', () => {
  it('takes the first four trending titles that have a backdrop, with their logos [spec: auth/sign-in-backdrop]', async () => {
    const trending = [
      item(1, 'https://img.test/1.jpg'),
      item(2, null),
      ...[3, 4, 5, 6].map((id) => item(id, `https://img.test/${id}.jpg`)),
    ]
    const { deps, calls } = depsWith(async () => trending, { 1: 'https://img.test/1.png', 3: new Error('timeout') })

    const backdrops = await listSignInBackdrops(deps, 'zh-CN')

    expect(backdrops).toEqual([
      { title: 'Title 1', backdropUrl: 'https://img.test/1.jpg', logoUrl: 'https://img.test/1.png' },
      { title: 'Title 3', backdropUrl: 'https://img.test/3.jpg', logoUrl: null },
      { title: 'Title 4', backdropUrl: 'https://img.test/4.jpg', logoUrl: null },
      { title: 'Title 5', backdropUrl: 'https://img.test/5.jpg', logoUrl: null },
    ])
    expect(calls[0]).toEqual({ trending: 'zh-CN' })
    expect(calls).not.toContainEqual({ details: 'movie:6' })
  })

  it('shows no art rather than failing the sign-in screen when TMDB is unreachable', async () => {
    const { deps } = depsWith(async () => {
      throw new Error('unreachable')
    }, {})
    await expect(listSignInBackdrops(deps)).resolves.toEqual([])
  })
})
