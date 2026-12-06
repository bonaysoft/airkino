import type { Env } from '@server/env'
import {
  memoryConnectorPlaylists,
  memorySongAvailability,
  memorySongLists,
  memorySongs,
} from '@server/test-support/memory-music'
import { describe, expect, it } from 'vitest'
import { syncConnector } from './connectors'
import type { Deps } from './deps'
import type { ConnectorRecord, MusicPlatform } from './ports'

describe('music connector contract', () => {
  it('synchronizes a second provider through the registry without provider-specific branches', async () => {
    const secret = 'fake-provider-secret-at-least-32-characters'
    const connector: ConnectorRecord = {
      id: 'connector-fake',
      userId: 'user-1',
      kind: 'fake-music',
      externalAccountId: 'account-1',
      displayName: 'Fake Music',
      avatarUrl: null,
      settings: {},
      credentialsEncrypted: null,
      status: 'connected',
      enabled: true,
      lastSyncedAt: null,
      lastError: null,
      lastResult: null,
      createdAt: '2026-07-21T00:00:00.000Z',
      updatedAt: '2026-07-21T00:00:00.000Z',
    }
    const songs = memorySongs()
    const lists = memorySongLists(songs)
    const playlists = memoryConnectorPlaylists({ 'connector-fake': { userId: 'user-1', kind: 'fake-music' } })
    // The member chose the playlist before: it syncs into a list of theirs.
    const chosen = await playlists.repo.upsert(
      'connector-fake',
      {
        externalId: 'playlist-1',
        title: 'Playlist',
        description: null,
        coverUrl: null,
        ownerName: null,
        trackCount: 0,
        remoteUpdatedAt: null,
      },
      1,
    )
    const list = await lists.repo.create('user-1', 'Playlist')
    await playlists.repo.setList(chosen.id, list.id, 1)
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
      connectorsRepo: {
        get: async () => connector,
        markSynced: async () => undefined,
      },
      musicPlatforms: new Map([['fake-music', platform]]),
      songsRepo: songs.repo,
      songListsRepo: lists.repo,
      connectorPlaylistsRepo: playlists.repo,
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
  })
})
