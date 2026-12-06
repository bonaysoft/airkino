import { MusicProviderError } from '@server/modules/metadata'
import { musicSourceUrl } from '@shared/music-source'
import type { MusicIdSource, MusicIdType } from '@shared/types/metadata'
import type { MusicSourceItem } from '@shared/types/views'
import type { Deps } from './deps'

/**
 * A Deezer, Spotify or Apple Music item by its id there, with the MusicBrainz ids AirMeta matched
 * it to. Airkino matches nothing by name itself: an item AirMeta has not matched stays unmatched.
 * Throws a 404 when the service has no such item and a 502 when AirMeta cannot answer.
 */
export async function getMusicSourceItem(
  deps: Pick<Deps, 'musicIds'>,
  source: MusicIdSource,
  type: MusicIdType,
  id: string,
): Promise<MusicSourceItem> {
  const unavailable = new MusicProviderError('AirMeta cannot be reached.', 502, 'AIRMETA_UNAVAILABLE')
  if (!deps.musicIds) throw unavailable
  const [match] = await deps.musicIds.match([{ source, type, id }]).catch(() => {
    throw unavailable
  })
  if (match === undefined) throw unavailable
  if (match === null) throw new MusicProviderError('Music resource not found.', 404, 'NOT_FOUND')
  return { source, type, id, ...match, sourceUrl: musicSourceUrl(source, type, id) }
}
