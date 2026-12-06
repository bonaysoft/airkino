import { resolveSourceTarget } from '@server/modules/metadata'
import type { SignInBackdrop } from '@shared/types/views'
import type { Deps } from './deps'

const BACKDROP_COUNT = 4
const WATCH_REGION = 'US'

/**
 * The art behind the sign-in screen: the titles trending on TMDB today, never this
 * library's own content, since the visitor has not signed in. Empty when TMDB is unreachable.
 */
export async function listSignInBackdrops(deps: Deps, language?: string): Promise<SignInBackdrop[]> {
  try {
    const source = await resolveSourceTarget(deps, 'tmdb', language)
    const trending = (await deps.mediaProvider.trending(source)).filter((item) => item.backdropUrl)
    return await Promise.all(
      trending.slice(0, BACKDROP_COUNT).map(async (item) => ({
        title: item.title,
        backdropUrl: item.backdropUrl as string,
        logoUrl: await deps.mediaProvider
          .details(source, item.kind, item.id, WATCH_REGION)
          .then((details) => details.logoUrl)
          .catch(() => null),
      })),
    )
  } catch {
    return []
  }
}
