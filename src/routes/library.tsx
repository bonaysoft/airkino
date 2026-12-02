import { useTranslation } from 'react-i18next'
import { LibraryHeader } from '@/components/library/library-navigation'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { useLibrary } from '@/contexts/library'
import { SavedBookPoster } from '@/routes/books'

// Saved films and series moved to Films & Series → Saved (routes/films-saved.tsx); saved books are
// also Books → Saved (routes/books.tsx). This page keeps the Library header's collection switch.

export function LibraryBooksPage() {
  const { t } = useTranslation()
  const { items: libraryStates, loading } = useLibrary()
  const items = libraryStates.filter((item) => item.kind === 'book' && item.savedAt)

  return (
    <>
      <LibraryHeader section="books" count={items.length} />
      <div className="mx-auto w-full min-w-0 max-w-[1680px] px-4 py-5 sm:px-6 lg:px-8 lg:py-6">
        {loading ? <LibraryGridSkeleton /> : null}
        {!loading && items.length > 0 ? (
          <div className="grid grid-cols-2 gap-x-3 gap-y-6 sm:gap-x-4 sm:gap-y-7 md:grid-cols-3 xl:grid-cols-5 2xl:grid-cols-6">
            {items.map((item) => (
              <SavedBookPoster key={item.mediaKey} mediaKey={item.mediaKey} />
            ))}
          </div>
        ) : null}
        {!loading && items.length === 0 ? (
          <Card className="flex min-h-80 items-center justify-center p-8 text-center text-muted-foreground">
            {t('noLibraryBooks')}
          </Card>
        ) : null}
      </div>
    </>
  )
}

function LibraryGridSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-6 sm:gap-x-4 sm:gap-y-7 md:grid-cols-3 xl:grid-cols-5 2xl:grid-cols-6">
      {[
        'library-skeleton-1',
        'library-skeleton-2',
        'library-skeleton-3',
        'library-skeleton-4',
        'library-skeleton-5',
      ].map((key) => (
        <div key={key} className="flex flex-col gap-3">
          <Skeleton className="aspect-[2/3] rounded-xl" />
          <Skeleton className="mx-1 h-4 w-2/3" />
          <Skeleton className="mx-1 h-3 w-1/2" />
        </div>
      ))}
    </div>
  )
}
