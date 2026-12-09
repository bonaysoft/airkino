import { type AirfinPlugin, BUILTIN_PLUGINS, MemoryCache, PluginRegistry } from '@tftt/airfin-core'

const IDS = ['tmdb-boxsets', 'smart-collections', 'intro-skipper'] as const

const shipped = new Map(BUILTIN_PLUGINS.map((plugin) => [plugin.id, plugin]))

function pick(id: (typeof IDS)[number]): AirfinPlugin {
  const plugin = shipped.get(id)
  if (!plugin) throw new Error(`airfin-core no longer ships the ${id} plugin`)
  return id === 'intro-skipper' ? { ...plugin, defaultInstalled: true, defaultEnabled: true } : plugin
}

const PLUGINS = IDS.map(pick)
const cache = new MemoryCache()

export function createPlugins(): PluginRegistry {
  return new PluginRegistry(PLUGINS, { cache })
}
