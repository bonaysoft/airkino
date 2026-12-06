import { FETCHED_SUBTITLE_STORAGE_ID } from '@server/domain/subtitle-search'
import {
  type Identity,
  type MediaServerUser,
  resolveAppPasswordSession,
  signInWithAppPassword,
  signOutAppPasswordSession,
} from '@server/modules/identity'
import type {
  AuthAdapter,
  JellyfinClientInfo,
  JellyfinUser,
  PlayTarget,
  StorageProvider,
  StorageRegistry,
} from '@tftt/airfin-core'
import type { LibraryDeps } from '../usecases/deps'
import { storedFilePlayback } from '../usecases/library-files'

/** What the built-in Jellyfin server's sign-in and storages read. */
export type JellyfinGatewayDeps = LibraryDeps & Pick<Identity, 'appPasswordsRepo'>

/** Jellyfin clients sign in with an Airkino username and one of that person's app passwords. */
export function createJellyfinAuth(deps: JellyfinGatewayDeps): AuthAdapter {
  return {
    async authenticateByName({ username, password, client }) {
      const result = await signInWithAppPassword(deps, { username, password, client: clientDetails(client) })
      return result ? { user: toJellyfinUser(result.user), accessToken: result.accessToken } : null
    },
    async authenticateToken(token) {
      const user = await resolveAppPasswordSession(deps, token)
      return user ? toJellyfinUser(user) : null
    },
    async getUser(userId) {
      const user = await deps.appPasswordsRepo.getUser(userId)
      return user ? toJellyfinUser(user) : null
    },
    async listUsers() {
      return (await deps.appPasswordsRepo.listUsers()).map(toJellyfinUser)
    },
    async logout(token) {
      await signOutAppPasswordSession(deps, token)
    },
  }
}

/**
 * Plays a library file by redirecting the client to a short-lived link from the file's storage,
 * or, for a storage without links, by streaming it through the Worker (the core forwards Range).
 * A file's remote id is its key in that storage.
 */
export function createJellyfinStorageRegistry(deps: JellyfinGatewayDeps, credentialsSecret: string): StorageRegistry {
  return {
    get(storageId) {
      if (storageId === FETCHED_SUBTITLE_STORAGE_ID) return fetchedSubtitleStorage(deps)
      const playTarget = async (key: string): Promise<PlayTarget> => {
        const access = await storedFilePlayback(deps, credentialsSecret, storageId, key)
        return access.kind === 'redirect'
          ? { mode: 'redirect', url: access.location }
          : { mode: 'proxy', url: access.request.url, headers: access.request.headers }
      }
      return {
        storageId,
        getPlayTarget: playTarget,
        async readSmallFile(key) {
          const target = await playTarget(key)
          const response = await fetch(target.url, target.mode === 'proxy' ? { headers: target.headers } : undefined)
          if (!response.ok)
            throw new Error(`Reading ${key} from storage ${storageId} failed with HTTP ${response.status}.`)
          return response.text()
        },
      }
    },
  }
}

/** Fetched subtitles are listed under a storage no storage has: their text is in the database. */
function fetchedSubtitleStorage(deps: JellyfinGatewayDeps): StorageProvider {
  return {
    storageId: FETCHED_SUBTITLE_STORAGE_ID,
    async getPlayTarget(key) {
      throw new Error(`Fetched subtitle ${key} is not a playable file.`)
    },
    async readSmallFile(key) {
      const subtitle = await deps.fetchedSubtitlesRepo.get(key)
      if (!subtitle) throw new Error(`Fetched subtitle ${key} no longer exists.`)
      return subtitle.content
    },
  }
}

function toJellyfinUser(user: MediaServerUser): JellyfinUser {
  return { id: user.id, name: user.name, isAdmin: user.role === 'admin', allowedLibraryIds: null }
}

function clientDetails(client: JellyfinClientInfo) {
  return {
    client: client.client ?? null,
    device: client.device ?? null,
    deviceId: client.deviceId ?? null,
    version: client.version ?? null,
  }
}
