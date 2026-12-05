const TIMEOUT_MS = 6000
const DOUBAN_COVER =
  /^https:\/\/img\d+\.doubanio\.com\/view\/(?:subject|celebrity|personage)\/[a-z]+\/public\/[\w.-]+\.(?:jpe?g|png|webp)$/
const COVER_TTL_SECONDS = 30 * 24 * 60 * 60

export async function readDoubanCoverImage(url: string): Promise<Response | null> {
  if (!DOUBAN_COVER.test(url)) return null
  try {
    const response = await fetch(url, {
      headers: {
        Accept: 'image/avif,image/webp,image/*',
        Referer: 'https://book.douban.com/',
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const type = response.headers.get('Content-Type') ?? ''
    if (!response.ok || !type.startsWith('image/')) {
      await response.body?.cancel()
      return null
    }
    return new Response(response.body, {
      headers: { 'Content-Type': type, 'Cache-Control': `public, max-age=${COVER_TTL_SECONDS}, immutable` },
    })
  } catch {
    return null
  }
}
