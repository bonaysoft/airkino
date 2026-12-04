import { I18nProvider } from '@videojs/react/i18n'
import { VideoPlayer as Player, Video, VideoSkin } from '@videojs/react/video'
import '@videojs/react/video/skin.css'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'

/**
 * Video.js's own skin over one stream: an indexed file, or a download's file while it downloads.
 * The skin brings its own error dialog. The full-screen web player (web-player.tsx) draws
 * Airkino's controls over the same engine.
 */
export function VideoPlayer({ src, label, className }: { src: string; label: string; className?: string }) {
  const { i18n } = useTranslation()
  return (
    <I18nProvider locale={i18n.language}>
      <Player>
        <VideoSkin
          className={cn(
            'aspect-video w-full overflow-hidden rounded-lg bg-shade [--media-accent-color:var(--brand)] [--media-accent-text-color:var(--brand-ink)] [--media-border-radius:var(--radius-lg)] [--media-object-fit:contain]',
            className,
          )}
        >
          <Video src={src} autoPlay playsInline preload="auto" aria-label={label} />
        </VideoSkin>
      </Player>
    </I18nProvider>
  )
}
