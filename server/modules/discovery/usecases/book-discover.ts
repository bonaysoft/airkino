import { MetadataBusyError } from '@server/kernel/errors'
import { listLibraryBooks } from '@server/modules/library'
import { discoverBooks, readDoubanBookChart } from '@server/modules/metadata'
import { BOOK_DISCOVER_SUBJECTS, type BookDiscover } from '@shared/types'
import type { Deps } from './deps'

export async function getBookDiscover(deps: Deps, userId: string): Promise<BookDiscover> {
  const paging = { page: 1, pageSize: 24 }
  const lists = {
    trending: discoverBooks(deps, { ...paging, mode: 'trending', period: 'weekly' }),
    'douban-new': readDoubanBookChart(deps, { ...paging, list: 'latest' }),
    'douban-top250': readDoubanBookChart(deps, { ...paging, list: 'top250' }),
    ...Object.fromEntries(
      BOOK_DISCOVER_SUBJECTS.map((subject) => [
        `subject-${subject}`,
        discoverBooks(deps, { ...paging, mode: 'subject', subject, period: 'weekly' }),
      ]),
    ),
  }
  const [shelves, library] = await Promise.all([
    Promise.all(
      Object.entries(lists).map(async ([key, result]) => {
        try {
          return [key, (await result).results] as const
        } catch (error) {
          if (error instanceof MetadataBusyError) throw error
          return [key, []] as const
        }
      }),
    ),
    listLibraryBooks(deps, userId),
  ])
  return { shelves: Object.fromEntries(shelves), library }
}
