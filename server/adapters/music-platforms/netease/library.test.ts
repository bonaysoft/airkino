import { afterEach, describe, expect, it, vi } from 'vitest'
import { neteaseMusicPlatform } from '.'
import { eapiRequest, weapiRequest } from './client'
import { parseProfileQuery } from './library'

vi.mock('./client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./client')>()),
  weapiRequest: vi.fn(),
  eapiRequest: vi.fn(),
}))

const weapi = vi.mocked(weapiRequest)
const eapi = vi.mocked(eapiRequest)

afterEach(() => vi.resetAllMocks())

const profile = { userId: 32953014, nickname: '网易云音乐', avatarUrl: 'https://p1.music.126.net/avatar.jpg' }

describe('Netease profile lookup', () => {
  it.each([
    ['https://music.163.com/#/user/home?id=32953014', '32953014'],
    ['https://music.163.com/user/home?id=32953014', '32953014'],
    ['https://y.music.163.com/m/user?id=32953014&userid=1', '32953014'],
    ['  32953014 ', '32953014'],
  ])('reads the user id in %s', (input, userId) => {
    expect(parseProfileQuery(input)).toEqual({ type: 'user', userId })
  })

  it.each([
    ['网易云音乐', { type: 'nickname', nickname: '网易云音乐' }],
    ['https://music.163.com/#/playlist?id=1', null],
    ['https://music.163.com/#/user/home?id=abc', null],
    ['https://example.com/user/home?id=1', null],
    ['   ', null],
  ])('reads %s as %j', (input, query) => {
    expect(parseProfileQuery(input)).toEqual(query)
  })

  it('verifies a profile link with the user detail', async () => {
    weapi.mockResolvedValueOnce({ body: { code: 200, profile }, cookies: [] })

    const found = await neteaseMusicPlatform.open(null).findProfile('https://music.163.com/#/user/home?id=32953014')

    expect(found).toEqual([
      { externalAccountId: '32953014', displayName: '网易云音乐', avatarUrl: 'https://p1.music.126.net/avatar.jpg' },
    ])
    expect(weapi).toHaveBeenCalledWith('/weapi/v1/user/detail/32953014', {}, [])
    expect(eapi).not.toHaveBeenCalled()
  })

  it('finds nothing for a user id NetEase does not know', async () => {
    weapi.mockResolvedValueOnce({ body: { code: 404, message: 'user not found' }, cookies: [] })

    await expect(neteaseMusicPlatform.open(null).findProfile('1')).resolves.toEqual([])
  })

  it('searches users by nickname', async () => {
    eapi.mockResolvedValueOnce({
      body: { code: 200, result: { userprofiles: [profile, { userId: 2, nickname: '网易云音乐小秘书' }, {}] } },
      cookies: [],
    })

    const found = await neteaseMusicPlatform.open(null).findProfile('网易云音乐')

    expect(found).toEqual([
      { externalAccountId: '32953014', displayName: '网易云音乐', avatarUrl: 'https://p1.music.126.net/avatar.jpg' },
      { externalAccountId: '2', displayName: '网易云音乐小秘书', avatarUrl: null },
    ])
    expect(eapi).toHaveBeenCalledWith(
      '/api/cloudsearch/pc',
      expect.objectContaining({ s: '网易云音乐', type: 1002 }),
      [],
    )
    expect(weapi).not.toHaveBeenCalled()
  })

  it('does not ask NetEase about a link to something other than a user', async () => {
    await expect(neteaseMusicPlatform.open(null).findProfile('https://music.163.com/#/playlist?id=1')).resolves.toEqual(
      [],
    )
    expect(weapi).not.toHaveBeenCalled()
    expect(eapi).not.toHaveBeenCalled()
  })
})

describe('Netease profile playlists', () => {
  it("pages through a profile's public playlists without looking up an account", async () => {
    weapi
      .mockResolvedValueOnce({
        body: { more: true, playlist: [{ id: 1, name: 'Liked', trackCount: 3, creator: { nickname: 'Owner' } }] },
        cookies: [],
      })
      .mockResolvedValueOnce({ body: { more: false, playlist: [{ id: 2, name: 'Followed' }] }, cookies: [] })

    const playlists = await neteaseMusicPlatform.open(null).listPlaylists('32953014')

    expect(playlists.map((item) => [item.externalId, item.title, item.ownerName])).toEqual([
      ['1', 'Liked', 'Owner'],
      ['2', 'Followed', null],
    ])
    expect(weapi.mock.calls).toEqual([
      ['/weapi/user/playlist', { uid: '32953014', limit: 100, offset: 0, includeVideo: true }, []],
      ['/weapi/user/playlist', { uid: '32953014', limit: 100, offset: 100, includeVideo: true }, []],
    ])
  })

  it("reads a profile's playlists with the account a session was opened with", async () => {
    weapi.mockResolvedValueOnce({ body: { more: false, playlist: [] }, cookies: [] })

    await neteaseMusicPlatform.open(['MUSIC_U=session']).listPlaylists('7')

    expect(weapi).toHaveBeenCalledWith('/weapi/user/playlist', expect.objectContaining({ uid: '7' }), [
      'MUSIC_U=session',
    ])
  })

  it('rejects a profile id that is not a NetEase user id', async () => {
    await expect(neteaseMusicPlatform.open(null).listPlaylists('me')).rejects.toThrow('Netease profile id is invalid.')
    expect(weapi).not.toHaveBeenCalled()
  })
})
