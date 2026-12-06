import type { Env } from '@server/env'
import type { MusicPlatform } from '@server/modules/acquisition'
import { memorySongAvailability, memorySongLists, memorySongs } from '@server/test-support/memory-music'
import { describe, expect, it, vi } from 'vitest'
import {
  connectorRecord,
  createMemoryConnectorsRepo,
  createMemorySubscriptionsRepo,
  subscriptionRecord,
} from '../testing'
import { syncConnector } from './connectors'
import type { Deps } from './deps'
import { checkSubscription } from './subscription-check'

vi.mock('./subscription-check', () => ({ checkSubscription: vi.fn(async () => undefined) }))

describe('music connector contract', () => {
  it('synchronizes a second provider through the registry without provider-specific branches', async () => {
    const secret = 'fake-provider-secret-at-least-32-characters'
    const connector = connectorRecord({
      id: 'connector-fake',
      userId: 'user-1',
      kind: 'fake-music',
      externalAccountId: 'account-1',
      displayName: 'Fake Music',
    })
    const connectors = createMemoryConnectorsRepo([connector])
    const subscriptions = createMemorySubscriptionsRepo()
    const songs = memorySongs()
    const lists = memorySongLists(songs)
    // The member chose the playlist before: it syncs into a list of theirs.
    const list = await lists.repo.create('user-1', 'Playlist')
    const chosen = await subscriptions.subscribe(
      subscriptionRecord({
        userId: 'user-1',
        source: 'playlist',
        sourceKey: 'fake-music:playlist-1',
        connectorId: 'connector-fake',
        listId: list.id,
        title: 'Playlist',
      }),
    )
    const platform = {
      id: 'fake-music',
      capabilities: ['profiles', 'download'],
      accountAuth: { modes: ['qr'] },
      open: (credentials: unknown) => {
        // A linked profile is read anonymously when the service has no music source.
        expect(credentials).toBeNull()
        return {
          findProfile: async (input: string) => [{ externalAccountId: input, displayName: 'Fake', avatarUrl: null }],
          listPlaylists: async (profileId: string) => {
            expect(profileId).toBe('account-1')
            return [
              {
                externalId: 'playlist-1',
                title: 'Playlist',
                description: null,
                coverUrl: null,
                ownerName: null,
                trackCount: 1,
                remoteUpdatedAt: null,
              },
            ]
          },
          listTracks: async () => [
            {
              provider: 'fake-music',
              externalId: 'track-1',
              mediaKey: 'fake-music:track:track-1',
              title: 'Track',
              artists: ['Artist'],
              release: null,
              coverUrl: null,
              durationMs: null,
              isrcs: [],
            },
          ],
          getReleases: async () => [],
          checkTrackAvailability: async () => ({ results: new Map(), interrupted: null }),
          resolve: async () => {
            throw new Error('Not used by sync.')
          },
        }
      },
    } as never as MusicPlatform
    const deps = {
      connectorsRepo: connectors,
      subscriptionsRepo: subscriptions,
      musicPlatforms: new Map([['fake-music', platform]]),
      songsRepo: songs.repo,
      songListsRepo: lists.repo,
      songAvailabilityRepo: memorySongAvailability().repo,
      // No music source is set up: the sync checks no availability.
      musicSourcesRepo: { findByPlatform: async () => null },
    } as never as Deps

    await expect(
      syncConnector(deps, { connectorCredentialsSecret: secret } as Env, 'user-1', connector.id, 'manual'),
    ).resolves.toEqual({ capability: 'music.playlists.read', playlists: 1, selectedPlaylists: 1, tracks: 1 })
    expect((await lists.repo.entries(list.id)).map((entry) => [entry.song.provider, entry.song.externalId])).toEqual([
      ['fake-music', 'track-1'],
    ])
    // The service's playlists are offered on the connector, and the chosen one is checked once its songs are in.
    expect((await connectors.get('user-1', connector.id))?.playlists.map((playlist) => playlist.trackCount)).toEqual([
      1,
    ])
    expect(checkSubscription).toHaveBeenCalledWith(deps, expect.anything(), expect.objectContaining({ id: chosen.id }))
  })
})
