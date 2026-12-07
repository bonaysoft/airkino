import type { ConnectorSummary } from '@shared/types/subscriptions'
import { type LucideIcon, Music2 } from 'lucide-react'
import type { ComponentType } from 'react'
import { NeteaseConnectorDialog } from './netease'

export interface MusicPlatformUiModule {
  kind: string
  Icon: LucideIcon
  titleKey: string
  glyphKey: string
  descriptionKey: string
  Configure: ComponentType<{
    connector: ConnectorSummary | null
    onChanged: () => Promise<unknown>
    triggerClassName?: string
  }>
}

export const musicPlatformUiModules: readonly MusicPlatformUiModule[] = [
  {
    kind: 'netease',
    Icon: Music2,
    titleKey: 'neteaseMusic',
    glyphKey: 'importNeteaseGlyph',
    descriptionKey: 'neteaseConnectorDescription',
    Configure: NeteaseConnectorDialog,
  },
]

export function findMusicPlatformUiModule(kind: string): MusicPlatformUiModule | null {
  return musicPlatformUiModules.find((module) => module.kind === kind) ?? null
}
