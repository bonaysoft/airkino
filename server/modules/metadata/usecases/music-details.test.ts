import { expect, it, vi } from 'vitest'
import type { MusicReadDeps } from './music-details'
import { readMusicAlbum, readMusicRecording } from './music-details'

const id = 'a74b1b7f-71a5-4011-9441-d0b5e4122711'

it('routes album groups, editions and recordings by their respective identifiers [spec: music/get/airmeta-edition]', async () => {
  const album = vi.fn(async () => ({ title: 'Album' }))
  const recording = vi.fn(async () => ({ title: 'Song' }))
  const deps = { musicDetail: { album, recording } } as unknown as MusicReadDeps
  await expect(readMusicAlbum(deps, `musicbrainz:release-group:${id}`)).resolves.toEqual({ title: 'Album' })
  expect(album).toHaveBeenLastCalledWith(id, 'release-group')
  await expect(readMusicAlbum(deps, `musicbrainz:release:${id}`)).resolves.toEqual({ title: 'Album' })
  expect(album).toHaveBeenLastCalledWith(id, 'release')
  await expect(readMusicRecording(deps, `musicbrainz:recording:${id}`)).resolves.toEqual({ title: 'Song' })
  expect(recording).toHaveBeenCalledExactlyOnceWith(id)
})

it('rejects identifiers of the wrong resource type', () => {
  const deps = { musicDetail: {} } as MusicReadDeps
  expect(() => readMusicAlbum(deps, `musicbrainz:recording:${id}`)).toThrow('Invalid album identifier')
  expect(() => readMusicRecording(deps, `musicbrainz:release-group:${id}`)).toThrow('Invalid recording identifier')
})
