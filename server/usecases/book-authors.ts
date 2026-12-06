import { BookProviderError } from '@server/modules/metadata'
import { parseBookAuthorId } from '@shared/book-address'
import type { BookAuthorDetails } from '@shared/types'
import { bookImage, readBookPage, readComposedBook } from './books'
import type { Deps } from './deps'

function authorPath(id: string): string {
  const author = parseBookAuthorId(id)
  if (!author) throw new BookProviderError('Unsupported book author', 400)
  return `authors/${encodeURIComponent(author.source === 'douban' ? `douban:${author.id}` : author.id)}`
}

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
  return readBookPage(deps, `${authorPath(id)}/works`, page, Math.min(pageSize, 50), { sort })
}

/** Annotates the related works with drive availability in one local read. */
export async function listRelatedBookWorks(deps: Deps, id: string, page: number, pageSize: number) {
  const [works, files] = await Promise.all([
    listBookAuthorWorks(deps, id, page, pageSize),
    deps.bookLibraryRepo.listFiles(),
  ])
  const held = new Set(files.map(({ book }) => book.bookKey))
  return { ...works, results: works.results.map((item) => ({ ...item, held: held.has(item.mediaKey) })) }
}
