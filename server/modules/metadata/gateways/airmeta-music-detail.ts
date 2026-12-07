import { buildMusicBrainzMediaKey as key } from '@shared/media-key'
import type { MusicMedium } from '@shared/types/metadata'
import { z } from 'zod'
import { type MusicDetailProvider, MusicProviderError } from '../ports'
import { AIRMETA_ORIGIN, throwIfMetadataBusy } from './metadata-cloud'

const str = z.string().nullable()
const num = z.number().nullable()
const credit = z.object({ mbid: str, name: z.string(), joinPhrase: z.string() })
const edition = z.object({ mbid: z.string(), title: z.string(), date: str, country: str, status: str })
const images = z.object({ imageUrl: str, thumbnailUrl: str })
const detail = images.extend({
  requestedId: z.string(),
  degraded: z.boolean(),
  fallbackImageUrl: str,
  coverSource: z.enum(['deezer', 'caa']).nullable().optional(),
})
const album = detail.extend({
  releaseGroup: z.string(),
  title: z.string(),
  artist: z.string(),
  artists: z.array(credit),
  firstReleaseDate: str,
  primaryType: str,
  secondaryTypes: z.array(z.string()),
  genres: z.array(z.string()),
  preferredRelease: edition.extend({ barcode: str, formats: z.array(z.string()) }).nullable(),
  editions: z.array(edition),
  backImageUrl: str,
  discs: z.array(z.object({ discNumber: num, title: str, format: str })),
  tracks: z.array(z.object({ position: num, discNumber: num, title: z.string(), recording: z.string(), length: num })),
})
const recording = detail.extend({
  recording: z.string(),
  title: z.string(),
  artists: z.array(credit),
  length: num,
  isrcs: z.array(z.string()),
  album: z.object({ releaseGroup: z.string(), title: z.string(), year: num }).nullable(),
})
const related = z.object({ mbid: z.string(), name: z.string(), beginYear: num, endYear: num, ended: z.boolean() })
const artist = images.extend({
  mbid: z.string(),
  requestedId: z.string(),
  degraded: z.boolean(),
  name: z.string(),
  type: str,
  country: str,
  disambiguation: str,
  beginYear: num,
  endYear: num,
  genres: z.array(z.string()),
  backgroundUrl: str,
  imageSource: z.enum(['deezer', 'fanart']).nullable(),
  biography: z.object({ summary: z.string(), url: z.string(), language: z.string() }).nullable(),
  links: z.object({ deezerId: str, wikidataId: str }),
  members: z.array(related),
  groups: z.array(related),
  listens: z.object({ listenCount: z.number(), listenerCount: num }).nullable(),
})
const similar = z.object({
  requestedId: z.string(),
  items: z.array(images.extend({ deezerId: z.string(), name: z.string(), mbid: str })).max(20),
})

const topTracks = z.object({
  requestedId: z.string(),
  items: z
    .array(
      images.extend({
        recording: z.string(),
        title: z.string(),
        artist: z.string(),
        length: num,
        listenCount: z.number(),
        release: z.object({ mbid: z.string(), title: z.string() }).nullable(),
      }),
    )
    .max(50),
})

function cover(value: z.infer<typeof detail>, backUrl: string | null = null) {
  const image = value.imageUrl
  const thumbnail = value.thumbnailUrl
  return {
    frontUrl: image ?? value.fallbackImageUrl,
    frontThumbnailUrl: thumbnail ?? image ?? value.fallbackImageUrl,
    backUrl,
    backThumbnailUrl: null,
  }
}

export function createAirMetaMusicDetail(
  origin = AIRMETA_ORIGIN,
  fetchImpl: typeof fetch = fetch,
): MusicDetailProvider {
  async function read<T extends { requestedId: string }>(path: string, mbid: string, schema: z.ZodType<T>): Promise<T> {
    const url = new URL(path, origin)
    const response = await fetchImpl(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    })
    await throwIfMetadataBusy(response, url, origin)
    if (!response.ok) {
      await response.body?.cancel()
      throw new MusicProviderError(
        'Music detail could not be read',
        response.status === 404 ? 404 : 502,
        'MUSIC_DETAIL_FAILED',
      )
    }
    const parsed = schema.safeParse(await response.json().catch(() => null))
    if (!parsed.success || parsed.data.requestedId !== mbid.toLowerCase()) {
      throw new MusicProviderError('Invalid music detail response', 502, 'MUSIC_DETAIL_FAILED')
    }
    return parsed.data
  }
  return {
    async album(mbid) {
      const value = await read(`/api/music/albums/${encodeURIComponent(mbid)}`, mbid, album)
      const mediaKey = key('release-group', value.releaseGroup)
      const preferred = value.preferredRelease
      const mediaByDisc = new Map<number, MusicMedium>()
      for (const disc of value.discs) {
        const position = disc.discNumber ?? mediaByDisc.size + 1
        mediaByDisc.set(position, { position, title: disc.title, format: disc.format, trackCount: 0, tracks: [] })
      }
      for (const track of value.tracks) {
        const position = track.discNumber ?? 1
        const disc = mediaByDisc.get(position) ?? { position, title: null, format: null, trackCount: 0, tracks: [] }
        disc.tracks.push({
          position: track.position ?? disc.tracks.length + 1,
          number: null,
          title: track.title,
          lengthMs: track.length,
          recordingMbid: track.recording,
          recordingMediaKey: key('recording', track.recording),
          isrcs: [],
        })
        disc.trackCount += 1
        mediaByDisc.set(position, disc)
      }
      const asEdition = (item: z.infer<typeof edition>) => ({
        ...item,
        mediaKey: key('release', item.mbid),
        barcode: null,
        formats: [],
      })
      return {
        degraded: value.degraded,
        mediaKey,
        detailMediaKey: mediaKey,
        provider: 'musicbrainz',
        resourceType: 'release-group',
        mbid: value.releaseGroup,
        releaseGroupMbid: value.releaseGroup,
        title: value.title,
        artist: value.artist,
        artists: value.artists.map(({ mbid: id, ...artist }) => ({ id, ...artist })),
        firstReleaseDate: value.firstReleaseDate,
        releaseYear: value.firstReleaseDate?.slice(0, 4) ?? null,
        releaseDate: preferred?.date ?? null,
        country: preferred?.country ?? null,
        primaryType: value.primaryType,
        secondaryTypes: value.secondaryTypes,
        disambiguation: null,
        coverArt: cover(value, value.backImageUrl),
        releaseMbid: preferred?.mbid ?? null,
        preferredRelease: preferred && {
          ...asEdition(preferred),
          barcode: preferred.barcode,
          formats: preferred.formats,
        },
        releases: value.editions.map(asEdition),
        barcode: preferred?.barcode ?? null,
        aliases: [],
        formats: preferred?.formats ?? [],
        media: [...mediaByDisc.values()],
        genres: value.genres,
      }
    },
    async recording(mbid) {
      const value = await read(`/api/music/recordings/${encodeURIComponent(mbid)}`, mbid, recording)
      const album = value.album
      return {
        mediaKey: key('recording', value.recording),
        title: value.title,
        artists: value.artists.map(({ mbid: id, ...artist }) => ({ id, ...artist })),
        durationMs: value.length,
        isrcs: value.isrcs,
        albumEditions: [],
        album: album && {
          mediaKey: key('release-group', album.releaseGroup),
          releaseGroupMbid: album.releaseGroup,
          title: album.title,
          releaseYear: album.year == null ? null : String(album.year),
          primaryType: null,
          coverArt: cover(value),
        },
      }
    },
    async artist(mbid, language) {
      const value = await read(
        `/api/music/artists/${encodeURIComponent(mbid)}?lang=${encodeURIComponent(language)}`,
        mbid,
        artist,
      )
      const { links, imageUrl, beginYear, endYear, members, groups, ...facts } = value
      const link = (item: z.infer<typeof related>) => ({ ...item, mediaKey: `musicbrainz:artist:${item.mbid}` })
      return {
        ...facts,
        members: members.map(link),
        groups: groups.map(link),
        sourceLinks: links,
        mediaKey: `musicbrainz:artist:${value.mbid}`,
        photoUrl: imageUrl ?? value.thumbnailUrl,
        beginYear: beginYear == null ? null : String(beginYear),
        endYear: endYear == null ? null : String(endYear),
      }
    },
    async similar(mbid) {
      return (await read(`/api/music/artists/${encodeURIComponent(mbid)}/similar-artists`, mbid, similar)).items
    },
    async topTracks(mbid) {
      const value = await read(`/api/music/recordings?artist=${encodeURIComponent(mbid)}`, mbid, topTracks)
      return value.items.map((item) => ({
        mediaKey: key('recording', item.recording),
        title: item.title,
        artist: item.artist,
        durationMs: item.length,
        listenCount: item.listenCount,
        albumTitle: item.release?.title ?? null,
        coverUrl: item.imageUrl,
        thumbnailUrl: item.thumbnailUrl ?? item.imageUrl,
      }))
    },
  }
}
