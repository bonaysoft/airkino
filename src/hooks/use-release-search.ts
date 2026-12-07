import type { TorrentFull } from '@shared/types/acquisition'
import type { TFunction } from 'i18next'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ReleaseSearchError } from '@/components/release-search-dialog'
import { ApiError } from '@/lib/api'
import {
  type ReleaseSearchProgress,
  type ReleaseSearchProgressHandler,
  searchMediaReleasesInSteps,
  searchResourceReleasesInSteps,
} from '@/lib/release-search'
import type { ReleaseSearchContext } from '@/lib/release-search-context'

export interface ReleaseSearchState {
  items: TorrentFull[]
  loading: boolean
  progress: ReleaseSearchProgress | null
  canSearchMore: boolean
  error: ReleaseSearchError | null
  /** Searches again from the start. */
  search: () => void
  /** Runs every step, past the point where the automatic search stopped early. */
  searchMore: () => void
}

const idle = { items: [], loading: true, progress: null, canSearchMore: false, error: null }

/**
 * Searches the indexers for a release while the component that shows it is mounted: it starts
 * when the context arrives, reports its progress and results as they come, and is aborted when
 * the component unmounts (the dialog closes) or a new search replaces it. Nothing survives it.
 */
export function useReleaseSearch(context: ReleaseSearchContext | null): ReleaseSearchState {
  const { t } = useTranslation()
  const [state, setState] = useState<Omit<ReleaseSearchState, 'search' | 'searchMore'>>(idle)
  const controller = useRef<AbortController | null>(null)
  const fingerprint = context?.fingerprint
  const contextRef = useRef(context)
  contextRef.current = context

  const run = useCallback(
    (exhaustive: boolean) => {
      const current = contextRef.current
      if (!current) return
      controller.current?.abort()
      const own = new AbortController()
      controller.current = own
      setState((previous) => ({ ...previous, loading: true, error: null, progress: null }))
      const onProgress: ReleaseSearchProgressHandler = (progress, items) => {
        if (!own.signal.aborted) setState((previous) => ({ ...previous, progress, items }))
      }
      const searching =
        current.mode === 'media'
          ? searchMediaReleasesInSteps(current.search, onProgress, { exhaustive, signal: own.signal })
          : searchResourceReleasesInSteps(current.search, onProgress, { signal: own.signal })
      searching.then(
        (outcome) => {
          if (own.signal.aborted) return
          setState({
            items: outcome.items,
            loading: false,
            progress: null,
            canSearchMore: outcome.stoppedEarly,
            error: null,
          })
        },
        (error: unknown) => {
          if (own.signal.aborted) return
          setState({ items: [], loading: false, progress: null, canSearchMore: false, error: searchError(error, t) })
        },
      )
    },
    [t],
  )

  useEffect(() => {
    if (!fingerprint) return
    setState(idle)
    run(false)
    return () => controller.current?.abort()
  }, [fingerprint, run])

  return { ...state, search: () => run(false), searchMore: () => run(true) }
}

function searchError(error: unknown, t: TFunction): ReleaseSearchError {
  if (error instanceof ApiError && (error.code === 'INDEXER_NOT_CONFIGURED' || error.status === 404)) {
    return {
      title: t('indexerNotConfiguredTitle'),
      description: t('indexerNotConfiguredDescription'),
      action: t('retrySearch'),
      tone: 'configuration',
    }
  }
  if (error instanceof ApiError && error.status === 502) {
    return {
      title: t('indexerConnectionFailedTitle'),
      description: t('indexerConnectionFailedDescription'),
      action: t('retrySearch'),
      tone: 'connection',
    }
  }
  return {
    title: t('indexerSearchFailedTitle'),
    description: error instanceof Error ? error.message : t('indexerSearchFailedDescription'),
    action: t('retrySearch'),
    tone: 'generic',
  }
}
