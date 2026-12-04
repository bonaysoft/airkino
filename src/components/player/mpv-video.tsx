import { useAttachMedia, useComposedRefs, useMediaInstance } from '@videojs/react'
import { forwardRef, useEffect, useRef, type VideoHTMLAttributes } from 'react'
import { MpvMedia } from './mpv-media'

interface MpvVideoProps extends Omit<VideoHTMLAttributes<HTMLVideoElement>, 'src' | 'autoPlay'> {
  /** An address mpv opens without the web session, such as a play address. */
  src: string
}

/** The class on `<html>` while mpv shows this video under the page, which makes the page clear. */
const CLEAR_PAGE = 'mpv-video'

/**
 * The web player's media in Jellyfin Desktop, in place of `<Video>`: mpv plays `src` under the
 * page, and the empty `<video>` element rendered here holds the subtitle tracks and fires the
 * media events. The page turns clear once this video plays, not before: until then mpv still
 * shows the last frame of whatever it played before, which the page keeps covered.
 */
export const MpvVideo = forwardRef<HTMLVideoElement, MpvVideoProps>(function MpvVideo(
  { src, children, ...props },
  ref,
) {
  const media = useMediaInstance(MpvMedia)
  const attachRef = useAttachMedia<HTMLVideoElement>(media)
  const elementRef = useRef<HTMLVideoElement>(null)
  const composedRef = useComposedRefs(ref, attachRef, elementRef)

  useEffect(() => {
    media.src = src
  }, [media, src])

  useEffect(() => {
    const element = elementRef.current
    if (!element) return
    const root = document.documentElement.classList
    const show = () => root.add(CLEAR_PAGE)
    const cover = () => root.remove(CLEAR_PAGE)
    element.addEventListener('playing', show)
    element.addEventListener('emptied', cover)
    return () => {
      element.removeEventListener('playing', show)
      element.removeEventListener('emptied', cover)
      cover()
    }
  }, [])

  return (
    <video ref={composedRef} {...props}>
      {children}
    </video>
  )
})
