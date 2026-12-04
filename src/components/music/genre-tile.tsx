import type { MusicChartGenreKey } from '@shared/music-charts'
import {
  AudioWaveform,
  Clapperboard,
  Disc3,
  Flame,
  Globe,
  Guitar,
  Heart,
  Leaf,
  type LucideIcon,
  MicVocal,
  Moon,
  Music4,
  PartyPopper,
  Piano,
  Radio,
  Sparkles,
  Sun,
  TreePalm,
  Wheat,
} from 'lucide-react'
import { Link } from 'react-router'
import { cn } from '@/lib/utils'

/** Each genre's hue (a `genre-*` token, DESIGN.md › Semantic) and the motif drawn on its tile. */
const GENRE_LOOKS: Record<MusicChartGenreKey, { tile: string; Icon: LucideIcon }> = {
  pop: { tile: 'bg-genre-pop', Icon: Sparkles },
  'hip-hop': { tile: 'bg-genre-hip-hop', Icon: MicVocal },
  rock: { tile: 'bg-genre-rock', Icon: Guitar },
  rnb: { tile: 'bg-genre-rnb', Icon: Heart },
  electro: { tile: 'bg-genre-electro', Icon: AudioWaveform },
  dance: { tile: 'bg-genre-dance', Icon: PartyPopper },
  alternative: { tile: 'bg-genre-alternative', Icon: Radio },
  asian: { tile: 'bg-genre-asian', Icon: Globe },
  jazz: { tile: 'bg-genre-jazz', Icon: Music4 },
  classical: { tile: 'bg-genre-classical', Icon: Piano },
  metal: { tile: 'bg-genre-metal', Icon: Flame },
  soul: { tile: 'bg-genre-soul', Icon: Disc3 },
  folk: { tile: 'bg-genre-folk', Icon: Leaf },
  country: { tile: 'bg-genre-country', Icon: Wheat },
  latin: { tile: 'bg-genre-latin', Icon: Sun },
  blues: { tile: 'bg-genre-blues', Icon: Moon },
  reggae: { tile: 'bg-genre-reggae', Icon: TreePalm },
  soundtrack: { tile: 'bg-genre-soundtrack', Icon: Clapperboard },
}

/** A genre as a coloured tile with its name and a large motif tilted off its corner. */
export function GenreTile({ genre, name, to }: { genre: MusicChartGenreKey; name: string; to: string }) {
  const { tile, Icon } = GENRE_LOOKS[genre]
  return (
    <Link
      to={to}
      data-theme="dark"
      className={cn(
        'group/genre relative isolate block h-[112px] w-[188px] flex-none snap-start overflow-hidden rounded-[12px] p-4 shadow-[0_4px_12px_color-mix(in_srgb,var(--shadow)_22%,transparent)] focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2 sm:h-[124px] sm:w-[208px]',
        tile,
      )}
    >
      {/* A sheen from the top-left and a shade toward the motif give the flat hue some depth. */}
      <span
        aria-hidden="true"
        className="absolute inset-0 -z-10 bg-[radial-gradient(120%_90%_at_0%_0%,color-mix(in_srgb,var(--ink)_22%,transparent),transparent_60%),linear-gradient(160deg,transparent_40%,color-mix(in_srgb,var(--shade)_30%,transparent))]"
      />
      <span className="relative block font-bold text-[18px] text-ink leading-tight tracking-[-0.01em] drop-shadow-[0_1px_8px_color-mix(in_srgb,var(--shade)_35%,transparent)]">
        {name}
      </span>
      <Icon
        aria-hidden="true"
        strokeWidth={1.8}
        className="absolute -right-3 -bottom-4 -z-10 size-[84px] rotate-[18deg] text-ink/80 transition-transform duration-500 ease-out-quint group-hover/genre:rotate-[6deg] group-hover/genre:scale-110 sm:size-[92px]"
      />
    </Link>
  )
}
