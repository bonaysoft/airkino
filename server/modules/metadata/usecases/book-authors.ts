import { parseBookAuthorId } from '@shared/book-address'
import type { BookAuthorDetails } from '@shared/types/metadata'
import { BookProviderError } from '../ports'
import { bookImage, readBookPage, readComposedBook } from './books'
import type { Deps } from './deps'

function authorId(id: string): string {
  const author = parseBookAuthorId(id)
  if (!author) throw new BookProviderError('Unsupported book author', 400)
  return author.source === 'douban' ? `douban:${author.id}` : author.id
}

const authorPath = (id: string) => `authors/${encodeURIComponent(authorId(id))}`

export async function getBookAuthor(deps: Deps, id: string, language?: string): Promise<BookAuthorDetails> {
  const { data: author } = await readComposedBook(
    deps,
    authorPath(id),
    new URLSearchParams(language ? { lang: language } : {}),
    'author',
  )
  const bio = author.biography
  return {
    ...author,
    id: author.id.replace(/^douban:/, 'douban-'),
    photoUrl: bookImage(author.photoUrl),
    biography: bio
      ? {
          text: bio.summary,
          url: bio.url,
          source: bio.url.includes('wikipedia.org')
            ? 'wikipedia'
            : bio.url.includes('douban.com')
              ? 'doubanbook'
              : 'openlibrary',
        }
      : null,
  }
}

export function listBookAuthorWorks(deps: Deps, id: string, page: number, pageSize: number, sort = 'popular') {
  return readBookPage(deps, 'works', page, Math.min(pageSize, 50), {
    author: authorId(id),
    orderBy: sort === 'newest' ? 'firstPublishYear desc' : 'popularity desc',
  })
}
