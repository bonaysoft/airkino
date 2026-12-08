import type { InstanceVersion } from '@shared/types/platform'
import { UPSTREAM_REPOSITORY_URL } from '@shared/version'
import { isNewerVersion, normalizeVersion } from '../domain/version'
import type { ReleaseCatalog } from '../ports'

export interface VersionDeps {
  releases?: ReleaseCatalog
}

export async function getInstanceVersion(
  deps: VersionDeps,
  currentRaw: string,
  commit: string | null,
): Promise<InstanceVersion> {
  const current = normalizeVersion(currentRaw)
  const latest = deps.releases ? await deps.releases.latest() : null
  const updateAvailable = latest !== null && isNewerVersion(current, latest.version)
  return {
    current,
    commit,
    updateAvailable,
    latest,
    repositoryUrl: UPSTREAM_REPOSITORY_URL,
  }
}
