import { env } from 'cloudflare:test'
import { createMetadataSettingsRepo } from '@server/adapters/repos/metadata-settings'
import { createMusicArtworkRepo } from '@server/adapters/repos/music-artwork'
import { createDb } from '@server/db/client'
import { findAlbumArtwork, findArtistArtwork } from '@server/usecases/music-artwork'
import { describe, expect, it, vi } from 'vitest'

const ART = { imageUrl: 'https://cdn/ok-1000.jpg', thumbnailUrl: 'https://cdn/ok-500.jpg' }
const NOW = 1_800_000_000_000

function depsWith(lookup: (albums: unknown[]) => Promise<unknown[]>) {
  const albumCovers = vi.fn(lookup)
  return {
    albumCovers,
    musicArtworkRepo: createMusicArtworkRepo(createDb(env)),
    metadataSettingsRepo: createMetadataSettingsRepo(createDb(env)),
    musicArtwork: { albumCovers, artistPhotos: vi.fn(async () => [ART]) } as never,
    metadataCloud: {
      baseUrl: (provider: string) => `https://airmeta.test/v1/${provider}`,
      providers: async () => ['deezer'],
      batch: async () => [],
    } as never,
  }
}

describe('official music artwork', () => {
  it("keeps Deezer's cover in D1 and serves it on the next page without asking Deezer again [spec: music/official-artwork]", async () => {
    const deps = depsWith(async (albums) => albums.map((_, index) => (index === 0 ? ART : null)))
    const albums = Array.from({ length: 30 }, (_, index) => ({
      key: `musicbrainz:release-group:artwork-${index}`,
      title: `Album ${index}`,
      artist: 'Radiohead',
    }))
    const first = await findAlbumArtwork(deps, albums, NOW)
    expect(first).toEqual(new Map([[albums[0]?.key, ART]]))

    const again = await findAlbumArtwork(deps, albums, NOW + 60_000)
    expect(again).toEqual(first)
    expect(deps.albumCovers).toHaveBeenCalledTimes(1)

    const rows = await env.DB.prepare('SELECT COUNT(*) AS n FROM music_artwork WHERE image_url IS NULL').first<{
      n: number
    }>()
    expect(rows?.n).toBeGreaterThanOrEqual(29)
  })

  it("keeps an artist's Deezer photo under their MusicBrainz key", async () => {
    const deps = depsWith(async () => [])
    const key = 'musicbrainz:artist:artwork-radiohead'
    await expect(findArtistArtwork(deps, [{ key, name: 'Radiohead' }], NOW)).resolves.toEqual(new Map([[key, ART]]))
    const row = await env.DB.prepare('SELECT image_url FROM music_artwork WHERE key = ?').bind(key).first()
    expect(row).toEqual({ image_url: ART.imageUrl })
  })
  it('asks Deezer nothing once the administrator turns Deezer off on the Sources page', async () => {
    const deps = depsWith(async (albums) => albums.map(() => ART))
    await deps.metadataSettingsRepo.saveAddon('deezer', { enabled: false, apiKey: null })
    const album = { key: 'musicbrainz:release-group:artwork-off', title: 'Kid A', artist: 'Radiohead' }
    await expect(findAlbumArtwork(deps, [album], NOW)).resolves.toEqual(new Map())
    expect(deps.albumCovers).not.toHaveBeenCalled()
    await deps.metadataSettingsRepo.saveAddon('deezer', { enabled: true, apiKey: null })
  })
})
