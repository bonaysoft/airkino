// A member links their public profile on a music service in Settings › Imports, with no sign-in,
// and its public playlists sync. Private playlists cannot be read by anyone.

import type { Env } from '@server/env'
import type { MusicPlatform } from '@server/modules/acquisition'
import { openPublicMusicSession } from '@server/modules/acquisition'
import type { ConnectorSummary, MusicProfileConnectorInput, MusicProfileSummary } from '@shared/types/subscriptions'
import { enqueueConnectorSync, toConnectorSummary } from './connectors'
import type { Deps } from './deps'

/** The service has no public profiles to link. */
export class MusicProfilesUnsupportedError extends Error {}
/** No profile has this id on the service. */
export class MusicProfileNotFoundError extends Error {}

/** Profiles a profile link, an id or a nickname names on a service, best match first. */
export async function findMusicProfiles(
  deps: Deps,
  env: Env,
  platformId: string,
  query: string,
): Promise<MusicProfileSummary[]> {
  const platform = profilePlatform(deps, platformId)
  const session = await openPublicMusicSession(deps, env, platform)
  return (await session.findProfile(query)).map((profile) => ({
    platform: platform.id,
    profileId: profile.externalAccountId,
    displayName: profile.displayName,
    avatarUrl: profile.avatarUrl,
  }))
}

/** Links, or changes, the member's profile on a service, then syncs its playlists. */
export async function linkMusicProfile(
  deps: Deps,
  env: Env,
  userId: string,
  input: MusicProfileConnectorInput,
): Promise<ConnectorSummary> {
  const platform = profilePlatform(deps, input.kind)
  const session = await openPublicMusicSession(deps, env, platform)
  const profile = (await session.findProfile(input.profileId)).find(
    (item) => item.externalAccountId === input.profileId,
  )
  if (!profile) throw new MusicProfileNotFoundError(`${platform.id} has no profile ${input.profileId}.`)
  const current = await deps.connectorsRepo.findByKind(userId, platform.id)
  const record = await deps.connectorsRepo.save(userId, platform.id, {
    externalAccountId: profile.externalAccountId,
    displayName: profile.displayName,
    avatarUrl: profile.avatarUrl,
    // Another profile has other playlists, so the playlists chosen to sync start over.
    settings: current?.externalAccountId === profile.externalAccountId ? current.settings : {},
    credentialsEncrypted: null,
    status: 'connected',
    enabled: current?.enabled ?? true,
  })
  await enqueueConnectorSync(deps, userId, record.id, `music-profile-link:${crypto.randomUUID()}`)
  return toConnectorSummary(deps, record)
}

function profilePlatform(deps: Deps, id: string): MusicPlatform {
  const platform = deps.musicPlatforms.get(id)
  if (!platform?.capabilities.includes('profiles')) {
    throw new MusicProfilesUnsupportedError(`${id} has no public profiles to link.`)
  }
  return platform
}
