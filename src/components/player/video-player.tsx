import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'

/**
 * The browser's own player over one stream: an indexed file, or a download's file while it
 * downloads. The complete player (tracks, resume, keyboard) replaces it later (G18).
 */
export function VideoPlayer({ src, label, className }: { src: string; label: string; className?: string }) {
  const { t } = useTranslation()
  const [failed, setFailed] = useState(false)
  return (
    <div className="grid gap-2">
      {/* biome-ignore lint/a11y/useMediaCaption: archived releases carry no caption track to offer */}
      <video
        src={src}
        controls
        autoPlay
        playsInline
        preload="auto"
        aria-label={label}
        className={cn('aspect-video w-full rounded-lg bg-black', className)}
        onError={() => setFailed(true)}
        onPlaying={() => setFailed(false)}
      />
      {failed ? (
        <p role="alert" className="text-destructive text-sm">
          {t('playerFailed')}
        </p>
      ) : null}
    </div>
  )
}
