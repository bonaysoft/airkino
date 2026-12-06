import type { BookFormat, LibraryBook, LibraryBookDetails, LibraryBookFile } from '@shared/types/library'
import type {
  BookAnnotation,
  BookAnnotationInput,
  BookAnnotationPatch,
  BookProgressInput,
  LibraryStateItem,
} from '@shared/types/shelf'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import { type AudiobookChapter, type AudiobookSession, useMusicPlayer } from '@/contexts/music-player'
import {
  createBookAnnotation,
  deleteBookAnnotation,
  getBookPageState,
  getLibraryBook,
  listBookAnnotations,
  listLibraryBooks,
  listLibraryBooksByAuthor,
  saveBookProgress,
  updateBookAnnotation,
} from '@/lib/api'
import { pollUnlessLive } from '@/lib/live'
import { type FileChapter, httpRangeReader, readM4bChapters } from '@/lib/m4b-chapters'
import { queryKeys } from '@/lib/query-keys'

export function useLibraryBooks() {
  return useQuery({ queryKey: queryKeys.books.drive.books, queryFn: listLibraryBooks })
}

/** The books the drive holds by an author, matched by the author's id. */
export function useLibraryBooksByAuthor(authorId: string) {
  return useQuery({
    queryKey: queryKeys.books.drive.byAuthor(authorId),
    queryFn: () => listLibraryBooksByAuthor(authorId),
    enabled: authorId.length > 0,
  })
}

export function useBookPageState(bookKey: string | null) {
  return useQuery({
    queryKey: queryKeys.books.drive.withRequests(bookKey),
    queryFn: () => getBookPageState(bookKey ?? ''),
    enabled: Boolean(bookKey),
    refetchInterval: (query) => pollUnlessLive(query.state.data?.requests?.length ? 15_000 : false)(),
  })
}

/** A held book's files and progress (null when the drive holds none), refreshed while a request brings it. */
export function useLibraryBook(bookKey: string | null, poll = false) {
  return useQuery({
    queryKey: queryKeys.books.drive.book(bookKey ?? ''),
    queryFn: () => getLibraryBook(bookKey ?? ''),
    enabled: Boolean(bookKey),
    refetchInterval: pollUnlessLive(poll ? 15_000 : false),
  })
}

/** Saves the member's place in one format of a book, quietly: the reader and the player call it often. */
export function useSaveBookProgress(bookKey: string, format: BookFormat) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: BookProgressInput) => saveBookProgress(bookKey, format, input),
    onSuccess: (progress) => {
      const updateBook = (book: LibraryBook): LibraryBook => ({
        ...book,
        progress: [...book.progress.filter((item) => item.format !== format), progress],
      })
      queryClient.setQueryData<LibraryBookDetails | null>(queryKeys.books.drive.book(bookKey), (current) =>
        current ? { ...current, book: updateBook(current.book) } : current,
      )
      queryClient.setQueryData<Awaited<ReturnType<typeof getBookPageState>>>(
        queryKeys.books.drive.withRequests(bookKey),
        (state) => (state?.book ? { ...state, book: updateBook(state.book) } : state),
      )
      queryClient.setQueryData<LibraryStateItem[]>(queryKeys.library.states, (current) =>
        current?.map((item) =>
          item.mediaKey === bookKey && item.heldBook ? { ...item, heldBook: updateBook(item.heldBook) } : item,
        ),
      )
      void queryClient.invalidateQueries({ queryKey: queryKeys.books.drive.books })
    },
  })
}

/** The member's highlights and notes in one ebook file, and the changes to them, kept in the cache as they land. */
export function useBookAnnotations(fileId: string) {
  const queryClient = useQueryClient()
  const key = queryKeys.books.drive.annotations(fileId)
  const list = useQuery({ queryKey: key, queryFn: () => listBookAnnotations(fileId) })
  const replace = (change: (items: BookAnnotation[]) => BookAnnotation[]) =>
    queryClient.setQueryData<BookAnnotation[]>(key, (current) => change(current ?? []))
  const create = useMutation({
    mutationFn: (input: BookAnnotationInput) => createBookAnnotation(fileId, input),
    onSuccess: (created) => replace((items) => [...items, created]),
  })
  const update = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: BookAnnotationPatch }) => updateBookAnnotation(fileId, id, patch),
    onSuccess: (updated) => replace((items) => items.map((item) => (item.id === updated.id ? updated : item))),
  })
  const remove = useMutation({
    mutationFn: (id: string) => deleteBookAnnotation(fileId, id),
    onSuccess: (_, id) => replace((items) => items.filter((item) => item.id !== id)),
  })
  return {
    annotations: list.data ?? [],
    create: create.mutateAsync,
    update: update.mutateAsync,
    remove: remove.mutateAsync,
  }
}

/** The audiobook's parts: one M4B, or one file per chapter. */
export function audiobookParts(files: LibraryBookFile[]): LibraryBookFile[] {
  return files.filter((file) => file.format === 'audiobook')
}

/** The chapters an audiobook of a single M4B names inside the file; an empty list otherwise. */
export function useAudiobookFileChapters(files: LibraryBookFile[]) {
  const parts = audiobookParts(files)
  const only = parts.length === 1 && ['m4b', 'm4a'].includes(parts[0].fileFormat) ? parts[0] : null
  return useQuery({
    queryKey: ['books', 'chapters', only?.id ?? ''] as const,
    queryFn: () => (only ? readM4bChapters(httpRangeReader(only.contentUrl)) : Promise.resolve([])),
    enabled: Boolean(only),
    staleTime: Number.POSITIVE_INFINITY,
  })
}

/** The listening order: an M4B's own chapters, or one chapter per part. */
export function audiobookChapters(parts: LibraryBookFile[], inner: FileChapter[]): AudiobookChapter[] {
  if (parts.length === 1 && inner.length > 0) {
    return inner.map((chapter) => ({ title: chapter.title, part: 0, start: chapter.start }))
  }
  return parts.map((part, index) => ({ title: part.title, part: index, start: 0 }))
}

/**
 * Plays a held audiobook in the mini player, from where the member stopped listening, and keeps
 * their place as it plays.
 */
export function usePlayAudiobook(details: LibraryBookDetails | null | undefined, inner: FileChapter[]) {
  const player = useMusicPlayer()
  const bookKey = details?.book.mediaKey ?? ''
  const save = useSaveBookProgress(bookKey, 'audiobook')
  const saveProgress = save.mutate
  return useCallback(
    (fromChapter?: number) => {
      if (!details) return
      const parts = audiobookParts(details.files)
      const chapters = audiobookChapters(parts, inner)
      const session: AudiobookSession = {
        bookKey,
        title: details.book.title,
        author: details.book.authors[0] ?? null,
        coverUrl: details.book.coverUrl,
        parts: parts.map((part) => ({ fileId: part.id, title: part.title, streamUrl: part.contentUrl })),
        chapters,
        onProgress: (progress) =>
          saveProgress({
            fileId: progress.fileId,
            location: String(progress.seconds),
            fraction: progress.fraction,
            chapter: progress.chapter,
          }),
      }
      if (fromChapter !== undefined) {
        const chapter = chapters[fromChapter]
        player.playBook(session, chapter ? { part: chapter.part, seconds: chapter.start } : undefined)
        return
      }
      const saved = details.book.progress.find((item) => item.format === 'audiobook')
      const part = saved ? parts.findIndex((item) => item.id === saved.fileId) : -1
      player.playBook(session, part >= 0 ? { part, seconds: Number(saved?.location) || 0 } : undefined)
    },
    [details, inner, bookKey, player, saveProgress],
  )
}
