// The instance's music sources (Admin › Indexers › Music sources): music service accounts the
// administrator signs in once, the way indexers are the instance's sources of torrents. Every song
// a request, an album or a member's Download takes from a service is fetched with its source's
// account. Members never sign in: they link a public profile, which is read with the source's
// account when there is one.

import { ConnectorCredentialsUnreadableError, decryptConnectorPayload } from '@server/domain/connector-credentials'
import { generateUuidV7 } from '@server/domain/uuidv7'
import type { Env } from '@server/env'
import { ResourceNotFoundError } from '@server/kernel/errors'
import type {
  MusicSourceHealthCheck,
  MusicSourcePlatformSummary,
  MusicSourceStatus,
  MusicSourceSummary,
} from '@shared/types'
import type { Deps } from './deps'
import { musicPlatformCanDownload } from './music-platforms'
import type {
  ConnectedMusicAccount,
  MusicPlatform,
  MusicPlatformSession,
  MusicSourceRecord,
  MusicTrackAvailabilityResult,
} from './ports'

/** How long a song's availability answer is trusted before the source checks it again. */
export const MUSIC_AVAILABILITY_TTL_MS = 6 * 60 * 60 * 1000
const MUSIC_AVAILABILITY_CHECK_PAGE_SIZE = 500
const SIGN_IN_LOST = 'The sign-in no longer works. Sign in to the account again.'

/** A music source whose account is open, ready to search and fetch songs. */
export interface OpenMusicSource {
  source: MusicSourceRecord
  platform: MusicPlatform
  session: MusicPlatformSession
}

/** Music services an administrator can sign in as a source: those that download songs with an account. */
export function listMusicSourcePlatforms(deps: Deps): MusicSourcePlatformSummary[] {
  return [...deps.musicPlatforms.values()]
    .filter((platform) => platform.accountAuth && musicPlatformCanDownload(platform))
    .map((platform) => ({ platform: platform.id, authModes: [...(platform.accountAuth?.modes ?? [])] }))
}

export async function listMusicSources(deps: Deps): Promise<MusicSourceSummary[]> {
  return (await deps.musicSourcesRepo.list()).map(toMusicSourceSummary)
}

export async function getMusicSource(deps: Deps, id: string): Promise<MusicSourceSummary> {
  return toMusicSourceSummary(await requireSource(deps, id))
}

export async function updateMusicSource(
  deps: Deps,
  id: string,
  patch: { enabled?: boolean; priority?: number },
): Promise<MusicSourceSummary> {
  const updated = await deps.musicSourcesRepo.update(id, patch, Date.now())
  if (!updated) throw new ResourceNotFoundError('Music source not found.')
  return toMusicSourceSummary(updated)
}

/** Removes a source. What it checked goes with it; the next source of the service checks again. */
export async function deleteMusicSource(deps: Deps, id: string): Promise<void> {
  if (!(await deps.musicSourcesRepo.delete(id, Date.now()))) throw new ResourceNotFoundError('Music source not found.')
  await deps.musicCollectionsRepo.clearTrackAvailabilities(id)
}

/** Signs in to the source's account now and records whether it still works. */
export async function checkMusicSourceHealth(deps: Deps, env: Env, id: string): Promise<MusicSourceHealthCheck> {
  const source = await requireSource(deps, id)
  const now = Date.now()
  let status: MusicSourceStatus = 'connected'
  let message: string | null = null
  try {
    const opened = await openSource(deps, env, source)
    const account = opened ? await opened.session.account() : null
    if (!account) {
      status = 'reauth_required'
      message = SIGN_IN_LOST
    }
  } catch (error) {
    status = 'error'
    message = error instanceof Error ? error.message : 'The music service could not be reached.'
  }
  await deps.musicSourcesRepo.update(id, { status, healthMessage: message, healthCheckedAt: now }, now)
  return { status, message, checkedAt: new Date(now).toISOString() }
}

/**
 * Saves the account an administrator signed in: the service's source takes it (signing in again
 * repairs a source whose sign-in expired), or a new source is made, on and searched last.
 */
export async function saveSignedInMusicSource(
  deps: Deps,
  platform: MusicPlatform,
  account: ConnectedMusicAccount,
  credentialsEncrypted: string,
): Promise<MusicSourceSummary> {
  const saved = await deps.musicSourcesRepo.save({
    id: generateUuidV7(),
    platform: platform.id,
    externalAccountId: account.externalAccountId,
    displayName: account.displayName,
    avatarUrl: account.avatarUrl,
    credentialsEncrypted,
    now: Date.now(),
  })
  return toMusicSourceSummary(saved)
}

/**
 * The sources that are on and still signed in, in their order, with their accounts open. A
 * source whose sign-in can no longer be read is marked so and skipped.
 */
export async function openMusicSources(deps: Deps, env: Env): Promise<OpenMusicSource[]> {
  const opened: OpenMusicSource[] = []
  for (const source of await deps.musicSourcesRepo.list()) {
    if (!usable(deps, source)) continue
    const open = await openSource(deps, env, source)
    if (open) opened.push(open)
  }
  return opened
}

/** The source of one music service, when it is on and still signed in. */
export async function openPlatformMusicSource(deps: Deps, env: Env, platform: string): Promise<OpenMusicSource | null> {
  const source = await deps.musicSourcesRepo.findByPlatform(platform)
  if (!source || !usable(deps, source)) return null
  return openSource(deps, env, source)
}

/**
 * A session for a service's public data, such as profiles and their playlists: with its music
 * source's account when one is on (fewer rate limits), anonymous otherwise.
 */
export async function openPublicMusicSession(
  deps: Deps,
  env: Env,
  platform: MusicPlatform,
): Promise<MusicPlatformSession> {
  return (await openPlatformMusicSource(deps, env, platform.id))?.session ?? platform.open(null)
}

/** Opens a source by id for a download key, whatever its state, so a key fails on a source that is gone. */
export async function openMusicSourceById(deps: Deps, env: Env, id: string): Promise<OpenMusicSource | null> {
  const source = await deps.musicSourcesRepo.get(id)
  if (!source || !usable(deps, source)) return null
  return openSource(deps, env, source)
}

/** A service answered that the source's account is no longer signed in: the source waits for the administrator. */
export async function recordMusicSourceAnswer(
  deps: Deps,
  source: MusicSourceRecord,
  availability: Pick<MusicTrackAvailabilityResult, 'reason'>,
): Promise<void> {
  if (availability.reason !== 'authentication_required') return
  await markSignInLost(deps, source)
}

/**
 * Checks, with the source's account, whether each song of the members' synced playlists from its
 * service can be fetched in full. The answer is kept for every member and checked again after a
 * few hours. A source that must be signed in again is skipped.
 */
export async function refreshMusicSourceAvailability(deps: Deps, env: Env, platform: string): Promise<void> {
  const open = await openPlatformMusicSource(deps, env, platform)
  if (!open) return
  const { source, session } = open
  const staleBefore = new Date(Date.now() - MUSIC_AVAILABILITY_TTL_MS).toISOString()
  let checkedTracks = 0
  while (true) {
    const candidates = await deps.musicCollectionsRepo.listTracksForAvailabilityCheck(
      source.id,
      source.platform,
      staleBefore,
      MUSIC_AVAILABILITY_CHECK_PAGE_SIZE,
    )
    if (candidates.length === 0) return
    const result = await session.checkTrackAvailability(candidates.map((track) => track.externalId))
    const checkedAt = new Date().toISOString()
    await deps.musicCollectionsRepo.setTrackAvailabilities(
      source.id,
      candidates.map((track) => {
        const availability = result.results.get(track.externalId) ?? {
          status: 'unknown' as const,
          reason: result.interrupted?.reason ?? 'malformed_response',
          providerCode: result.interrupted?.providerCode ?? null,
          providerDetails: {},
        }
        return { trackId: track.id, ...availability, checkedAt }
      }),
    )
    checkedTracks += result.results.size
    if (result.interrupted) {
      if (result.interrupted.reason === 'authentication_required') await markSignInLost(deps, source)
      console.warn(
        JSON.stringify({
          event: 'music_source.availability.interrupted',
          musicSourceId: source.id,
          checkedTracks,
          pendingTracks: candidates.length - result.results.size,
          reason: result.interrupted.reason,
          providerCode: result.interrupted.providerCode,
          message: result.interrupted.message,
        }),
      )
      return
    }
  }
}

export function toMusicSourceSummary(record: MusicSourceRecord): MusicSourceSummary {
  return {
    id: record.id,
    platform: record.platform,
    externalAccountId: record.externalAccountId,
    displayName: record.displayName,
    avatarUrl: record.avatarUrl,
    status: record.status,
    enabled: record.enabled,
    priority: record.priority,
    healthMessage: record.healthMessage,
    healthCheckedAt: record.healthCheckedAt === null ? null : new Date(record.healthCheckedAt).toISOString(),
    createdAt: new Date(record.createdAt).toISOString(),
    updatedAt: new Date(record.updatedAt).toISOString(),
  }
}

function usable(deps: Deps, source: MusicSourceRecord): boolean {
  return (
    source.enabled &&
    source.status !== 'reauth_required' &&
    musicPlatformCanDownload(deps.musicPlatforms.get(source.platform))
  )
}

async function openSource(deps: Deps, env: Env, source: MusicSourceRecord): Promise<OpenMusicSource | null> {
  const platform = deps.musicPlatforms.get(source.platform)
  if (!platform) return null
  let credentials: unknown
  try {
    credentials = await decryptConnectorPayload(env.connectorCredentialsSecret, source.credentialsEncrypted)
  } catch (error) {
    // Sealed with another secret: the administrator signs in again.
    if (!(error instanceof ConnectorCredentialsUnreadableError)) throw error
    await markSignInLost(deps, source)
    return null
  }
  return { source, platform, session: platform.open(credentials) }
}

async function markSignInLost(deps: Deps, source: MusicSourceRecord): Promise<void> {
  const now = Date.now()
  await deps.musicSourcesRepo.update(
    source.id,
    { status: 'reauth_required', healthMessage: SIGN_IN_LOST, healthCheckedAt: now },
    now,
  )
}

async function requireSource(deps: Deps, id: string): Promise<MusicSourceRecord> {
  const source = await deps.musicSourcesRepo.get(id)
  if (!source) throw new ResourceNotFoundError('Music source not found.')
  return source
}
