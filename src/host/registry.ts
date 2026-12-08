import type { DetectContext, HostApi, Match, ToolbeltPlugin } from '@toolbelt/api'
// The registry is the ONLY place that knows plugin paths.
import jwtDecode from '../../plugins/jwt-decode/index'

/** Built-in plugins. Order breaks score ties. */
export const plugins: ToolbeltPlugin[] = [jwtDecode]

export interface RankedMatch {
  plugin: ToolbeltPlugin
  match: Match
  /** Index of the plugin in the registry (tie-break). */
  order: number
}

export type HostFor = (plugin: ToolbeltPlugin) => HostApi

function toArray(r: Match | Match[] | null | undefined): Match[] {
  if (!r) return []
  return Array.isArray(r) ? r : [r]
}

/** Run every plugin's detect(); a failing plugin is isolated and ignored. */
export async function detectAll(
  input: string,
  ctx: DetectContext,
  hostFor: HostFor,
  list: ToolbeltPlugin[] = plugins,
): Promise<RankedMatch[]> {
  const per = await Promise.all(
    list.map(async (plugin, order): Promise<RankedMatch[]> => {
      try {
        const res = toArray(await plugin.detect(input, ctx, hostFor(plugin)))
        return res.map((match) => ({ plugin, match, order }))
      } catch (err) {
        console.warn(`[toolbelt] plugin "${plugin.manifest?.id}" detect() failed`, err)
        return []
      }
    }),
  )
  return per.flat().sort((a, b) => b.match.score - a.match.score || a.order - b.order)
}

/** Recent rows across plugins (registry order), capped. Failures isolated. */
export async function recentAll(
  hostFor: HostFor,
  limit = 5,
  list: ToolbeltPlugin[] = plugins,
): Promise<RankedMatch[]> {
  const per = await Promise.all(
    list.map(async (plugin, order): Promise<RankedMatch[]> => {
      if (!plugin.recent) return []
      try {
        return (await plugin.recent(hostFor(plugin))).map((match) => ({ plugin, match, order }))
      } catch (err) {
        console.warn(`[toolbelt] plugin "${plugin.manifest?.id}" recent() failed`, err)
        return []
      }
    }),
  )
  return per.flat().slice(0, limit)
}
