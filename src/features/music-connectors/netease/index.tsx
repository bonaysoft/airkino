import type { ConnectorSummary } from '@shared/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { LoaderCircle, Music2, Settings2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { type MusicSignInApi, NeteaseSignIn } from '@/features/music-sign-in/netease'
import {
  getConnectorLoginAttempt,
  listConnectorPlaylists,
  saveConnectorPlaylistSelection,
  startConnectorLogin,
  submitConnectorChallengeResponse,
} from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'

/** A member signs their own NetEase account in, to sync its playlists. */
const connectorSignIn: MusicSignInApi = {
  key: 'netease',
  start: async (method, input) => {
    const result = await startConnectorLogin('netease', method, input)
    return { attempt: result.attempt, done: Boolean(result.connector) }
  },
  get: async (attemptId) => {
    const result = await getConnectorLoginAttempt(attemptId)
    return { attempt: result.attempt, done: Boolean(result.connector) }
  },
  submit: async (attemptId, input) => {
    const result = await submitConnectorChallengeResponse(attemptId, input)
    return { attempt: result.attempt, done: Boolean(result.connector) }
  },
}

export function NeteaseConnectorDialog({
  connector,
  onChanged,
  triggerClassName,
}: {
  connector: ConnectorSummary | null
  onChanged: () => Promise<unknown>
  /** Renders the trigger as a plain button with this class (Settings › Imports rows). */
  triggerClassName?: string
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [selectedPlaylistIds, setSelectedPlaylistIds] = useState<Set<string> | null>(null)
  const finishLogin = useCallback(async () => {
    await onChanged()
    toast.success(t('neteaseConnected'))
  }, [onChanged, t])
  const playlists = useQuery({
    queryKey: queryKeys.connectors.playlists(connector?.id ?? ''),
    queryFn: async () => (await listConnectorPlaylists(connector?.id as string)).items,
    enabled: Boolean(open && connector),
  })
  const savePlaylistSelection = useMutation({
    mutationFn: () =>
      saveConnectorPlaylistSelection(connector?.id as string, [...(selectedPlaylistIds ?? new Set<string>())]),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.connectors.playlists(connector?.id ?? '') }),
        queryClient.invalidateQueries({ queryKey: queryKeys.music.library('playlist') }),
      ])
      setOpen(false)
      setSelectedPlaylistIds(null)
      toast.success(t('playlistSelectionSaved'))
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : t('playlistSelectionFailed')),
  })

  useEffect(() => {
    if (!open || !connector || !playlists.data || selectedPlaylistIds) return
    setSelectedPlaylistIds(
      new Set(playlists.data.filter((playlist) => playlist.libraryAddedAt).map((playlist) => playlist.id)),
    )
  }, [connector, open, playlists.data, selectedPlaylistIds])

  function changeOpen(nextOpen: boolean) {
    if (!nextOpen && savePlaylistSelection.isPending) return
    setOpen(nextOpen)
    if (nextOpen) {
      setSelectedPlaylistIds(null)
      return
    }
    setSelectedPlaylistIds(null)
  }

  function changePlaylistSelection(playlistId: string, selected: boolean) {
    setSelectedPlaylistIds((current) => {
      const next = new Set(
        current ?? playlists.data?.filter((playlist) => playlist.libraryAddedAt).map((playlist) => playlist.id),
      )
      if (selected) next.add(playlistId)
      else next.delete(playlistId)
      return next
    })
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger
        render={
          triggerClassName ? (
            <button type="button" className={triggerClassName} />
          ) : (
            <Button variant={connector ? 'outline' : 'default'} />
          )
        }
      >
        {triggerClassName ? null : <Settings2 />}
        {connector ? t('managePlaylists') : t('connect')}
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('neteaseMusic')}</DialogTitle>
          <DialogDescription>
            {connector ? t('playlistSelectionDescription') : t('neteaseLoginDescription')}
          </DialogDescription>
        </DialogHeader>
        {connector ? (
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault()
              savePlaylistSelection.mutate()
            }}
          >
            <div className="max-h-[55vh] space-y-2 overflow-y-auto pr-1">
              {playlists.isLoading ? <div className="text-muted-foreground text-sm">{t('loading')}</div> : null}
              {playlists.data?.map((playlist) => (
                <div key={playlist.id} className="flex items-center gap-3 rounded-lg border p-3">
                  {playlist.coverUrl ? (
                    <img src={playlist.coverUrl} alt="" className="size-12 rounded-md object-cover" />
                  ) : (
                    <div className="flex size-12 items-center justify-center rounded-md bg-muted">
                      <Music2 />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-sm">{playlist.title}</div>
                    <div className="text-muted-foreground text-xs">
                      {t('trackCount', { count: playlist.trackCount })}
                    </div>
                  </div>
                  <Switch
                    checked={selectedPlaylistIds?.has(playlist.id) ?? Boolean(playlist.libraryAddedAt)}
                    disabled={savePlaylistSelection.isPending}
                    onCheckedChange={(selected) => changePlaylistSelection(playlist.id, selected)}
                    aria-label={t('syncPlaylist')}
                  />
                </div>
              ))}
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={savePlaylistSelection.isPending}
                onClick={() => changeOpen(false)}
              >
                {t('cancel')}
              </Button>
              <Button type="submit" disabled={!selectedPlaylistIds || savePlaylistSelection.isPending}>
                {savePlaylistSelection.isPending ? (
                  <LoaderCircle data-icon="inline-start" className="animate-spin" />
                ) : null}
                {t('save')}
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <NeteaseSignIn api={connectorSignIn} active={open} onConnected={finishLogin} />
        )}
      </DialogContent>
    </Dialog>
  )
}
