import type { DownloadersRepo, IndexersRepo } from '../ports'

export async function sealStoredCredentials(deps: {
  downloadersRepo: Pick<DownloadersRepo, 'sealUnsealedCredentials'>
  indexersRepo: Pick<IndexersRepo, 'sealUnsealedCredentials'>
}): Promise<{ downloaders: number; indexers: number }> {
  return {
    downloaders: await deps.downloadersRepo.sealUnsealedCredentials(),
    indexers: await deps.indexersRepo.sealUnsealedCredentials(),
  }
}
