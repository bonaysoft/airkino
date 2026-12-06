import type { MusicPlatform } from '../../ports'
import { neteaseMusicPlatform } from './netease'

const platforms: readonly MusicPlatform[] = [neteaseMusicPlatform]

export function createMusicPlatformRegistry(): ReadonlyMap<string, MusicPlatform> {
  return new Map(platforms.map((platform) => [platform.id, platform]))
}
