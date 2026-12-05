import { afterEach, describe, expect, it, vi } from 'vitest'
import { readDoubanCoverImage } from './douban-cover'

const cover = 'https://img1.doubanio.com/view/subject/l/public/a.jpg'

describe('Douban cover proxy', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('adds the Douban referer and preserves the returned image', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('image', { headers: { 'Content-Type': 'image/jpeg' } }))
    vi.stubGlobal('fetch', fetcher)
    const response = await readDoubanCoverImage(cover)
    expect(await response?.text()).toBe('image')
    expect(response?.headers.get('Cache-Control')).toBe('public, max-age=2592000, immutable')
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(
      cover,
      expect.objectContaining({
        headers: expect.objectContaining({ Referer: 'https://book.douban.com/' }),
      }),
    )
  })

  it('rejects other hosts, invalid response types and upstream errors', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response('html')).mockRejectedValueOnce(new Error('down'))
    vi.stubGlobal('fetch', fetcher)
    await expect(readDoubanCoverImage('https://img1.doubanio.com.example.test/a.jpg')).resolves.toBeNull()
    expect(fetcher).not.toHaveBeenCalled()
    await expect(readDoubanCoverImage(cover)).resolves.toBeNull()
    await expect(readDoubanCoverImage(cover)).resolves.toBeNull()
  })
})
