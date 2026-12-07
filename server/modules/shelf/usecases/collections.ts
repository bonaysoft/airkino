import type { PageOf, PageWindow } from '@server/kernel/domain/page-window'
import { ResourceNotFoundError, ResourceUnavailableError } from '@server/kernel/errors'
import { type CatalogEntry, imageUrl } from '@server/modules/library'
import { resolveSourceTarget } from '@server/modules/metadata'
import type { MediaSearchItem } from '@shared/types/metadata'
import type { CollectionDetails, CollectionPart, CollectionSource, CollectionSummary } from '@shared/types/shelf'
import { collectionName, collectionPartState } from '../domain/collections'
import type { CollectionRecord } from '../ports'
import type { ShelfDeps } from './deps'

const SOURCE_ORDER: CollectionSource[] = ['smart', 'tmdb', 'manual']
const TOP_RATED_ID = 'smart-top-rated'
const SMART_ORDER = [TOP_RATED_ID, 'smart-recent-added']
const EMPTY_TOP_RATED: CollectionDetails = {
  id: TOP_RATED_ID,
  name: 'Top rated',
  source: 'smart',
  tmdbCollectionId: null,
  overview: null,
  posterUrl: null,
  backdropUrl: null,
  parts: [],
}

export async function listCollections(deps: ShelfDeps, window: PageWindow): Promise<PageOf<CollectionSummary>> {
  const lists = await deps.collectionsRepo.list()
  const rank = (list: { id: string; source: string }) => [
    SOURCE_ORDER.indexOf(collectionSource(list.source)),
    SMART_ORDER.includes(list.id) ? SMART_ORDER.indexOf(list.id) : SMART_ORDER.length,
  ]
  const ordered = lists
    .filter((list) => list.itemCount > 0)
    .sort((a, b) => {
      const [sourceA = 0, smartA = 0] = rank(a)
      const [sourceB = 0, smartB = 0] = rank(b)
      return sourceA - sourceB || smartA - smartB || a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
    })
  const page = ordered.slice(window.offset, window.offset + window.limit)
  const firstEntries = await deps.collectionsRepo.firstEntries(
    page.map((list) => list.id),
    4,
  )
  return {
    total: ordered.length,
    items: page
      .map((list) => ({ ...list, firstEntries: firstEntries.get(list.id) ?? [] }))
      .map(
        (list): CollectionSummary => ({
          id: list.id,
          name: collectionName(list.name),
          source: collectionSource(list.source),
          tmdbCollectionId: list.tmdbCollectionId,
          itemCount: list.itemCount,
          posterUrl: imageUrl(list.posterPath, 'w342'),
          posters: list.firstEntries.flatMap((entry) => {
            const url = imageUrl(entry.posterPath, 'w185')
            return url ? [url] : []
          }),
        }),
      ),
  }
}

export async function getCollection(deps: ShelfDeps, id: string, language?: string): Promise<CollectionDetails> {
  const list = await deps.collectionsRepo.get(id)
  if (!list && id === TOP_RATED_ID) return EMPTY_TOP_RATED
  if (!list) throw new ResourceNotFoundError('Collection not found.')
  if (list.tmdbCollectionId !== null) {
    const fromTmdb = await readTmdbCollection(deps, list.tmdbCollectionId, language, list)
    if (fromTmdb) return fromTmdb
  }
  return {
    id: list.id,
    name: collectionName(list.name),
    source: collectionSource(list.source),
    tmdbCollectionId: list.tmdbCollectionId,
    overview: list.overview,
    posterUrl: imageUrl(list.posterPath, 'w342'),
    backdropUrl: imageUrl(list.backdropPath, 'original'),
    parts: list.entries.flatMap((entry) => {
      const media = entryMedia(entry)
      return media ? [{ media, releaseDate: null, state: 'library' as const }] : []
    }),
  }
}

export async function getTmdbCollection(deps: ShelfDeps, tmdbCollectionId: number, language?: string) {
  const list = await deps.collectionsRepo.findByTmdbCollection(tmdbCollectionId)
  const details = await readTmdbCollection(deps, tmdbCollectionId, language, list)
  if (!details) throw new ResourceNotFoundError('Collection not found.')
  return details
}

async function readTmdbCollection(
  deps: ShelfDeps,
  tmdbCollectionId: number,
  language: string | undefined,
  list: CollectionRecord | null,
): Promise<CollectionDetails | null> {
  let source: Awaited<ReturnType<typeof resolveSourceTarget>>
  try {
    source = await resolveSourceTarget(deps, 'tmdb', language)
  } catch (error) {
    if (error instanceof ResourceUnavailableError && list) return null
    throw error
  }
  const collection = await deps.mediaProvider.collection(source, tmdbCollectionId)
  if (!collection) return null
  const held = new Set(
    (
      await deps.mediaFilesRepo.listByTitles(
        'movie',
        collection.parts.map((part) => part.media.id),
      )
    ).map((file) => file.tmdbId),
  )
  const today = new Date().toISOString().slice(0, 10)
  return {
    id: list?.id ?? null,
    name: collectionName(collection.name),
    source: 'tmdb',
    tmdbCollectionId,
    overview: collection.overview,
    posterUrl: collection.posterUrl,
    backdropUrl: collection.backdropUrl,
    parts: collection.parts.map(
      (part): CollectionPart => ({
        ...part,
        state: collectionPartState({ releaseDate: part.releaseDate, inLibrary: held.has(part.media.id) }, today),
      }),
    ),
  }
}

function collectionSource(source: string): CollectionSource {
  return source === 'tmdb' || source === 'smart' ? source : 'manual'
}

function entryMedia(entry: CatalogEntry): MediaSearchItem | null {
  if (entry.tmdbId === null || (entry.type !== 'Movie' && entry.type !== 'Series')) return null
  return {
    id: entry.tmdbId,
    kind: entry.type === 'Movie' ? 'movie' : 'tv',
    title: entry.title,
    originalTitle: entry.title,
    overview: entry.overview ?? '',
    posterUrl: imageUrl(entry.posterPath, 'w342'),
    backdropUrl: imageUrl(entry.backdropPath, 'w780'),
    releaseYear: entry.year ? String(entry.year) : null,
    rating: entry.rating ? Math.round(entry.rating * 10) / 10 : null,
    genres: [],
  }
}

export async function reconcileCollections(deps: ShelfDeps, options: { onlyWhenChanged: boolean }): Promise<boolean> {
  let source: Awaited<ReturnType<typeof resolveSourceTarget>> | null = null
  try {
    source = await resolveSourceTarget(deps, 'tmdb')
  } catch (error) {
    if (!(error instanceof ResourceUnavailableError)) throw error
  }
  return deps.collectionsRebuild.reconcile(source, options)
}
