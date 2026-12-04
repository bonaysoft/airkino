import { useAttachMedia, useComposedRefs, useMediaInstance } from '@videojs/react'
import { forwardRef, useEffect, type VideoHTMLAttributes } from 'react'
import { MpvMedia } from './mpv-media'

interface MpvVideoProps extends Omit<VideoHTMLAttributes<HTMLVideoElement>, 'src' | 'poster' | 'autoPlay'> {
  /** An address mpv opens without the web session, such as a play address. */
  src: string
}

/** The class on `<html>` while mpv draws a video under the page, which makes the page clear. */
const CLEAR_PAGE = 'mpv-video'

/**
 * The web player's media in Jellyfin Desktop, in place of `<Video>`: mpv plays `src` under the
 * page, and the empty `<video>` element rendered here holds the subtitle tracks and fires the
 * media events. The page is made clear while it is mounted so the video shows through.
 */
export const MpvVideo = forwardRef<HTMLVideoElement, MpvVideoProps>(function MpvVideo(
  { src, children, ...props },
  ref,
) {
  const media = useMediaInstance(MpvMedia)
  const attachRef = useAttachMedia<HTMLVideoElement>(media)
  const composedRef = useComposedRefs(ref, attachRef)

  useEffect(() => {
    media.src = src
  }, [media, src])

  useEffect(() => {
    document.documentElement.classList.add(CLEAR_PAGE)
    return () => document.documentElement.classList.remove(CLEAR_PAGE)
  }, [])

  return (
    <video ref={composedRef} {...props}>
      {children}
    </video>
  )
})
