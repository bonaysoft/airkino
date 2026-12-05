import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AlbumCover } from './music-chrome'

describe('album cover', () => {
  const thumbnail = 'https://cdn.test/thumbnail.jpg'
  const fallback = 'https://coverartarchive.org/release-group/album/front'

  it.each([thumbnail, null])('uses Cover Art Archive and then the placeholder (thumbnail: %s)', (url) => {
    const { container } = render(<AlbumCover url={url} fallbackUrl={fallback} />)
    if (url) {
      const primary = container.querySelector('img')!
      expect(primary.src).toBe(thumbnail)
      fireEvent.error(primary)
    }

    const alternative = container.querySelector('img')!
    expect(alternative.src).toBe(fallback)
    fireEvent.error(alternative)
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('svg')).toBeInTheDocument()
  })
})
