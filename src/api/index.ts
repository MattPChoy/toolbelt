/**
 * Toolbelt plugin API — the ONLY module a plugin may import from the app.
 *
 * Every tool is a plugin, including the built-in JWT Decode. Plugins never
 * import host internals (`src/host/**`); they get everything through the
 * `HostApi` handed to them. All host calls are async and take/return
 * structured-cloneable data, so a plugin can later move into a sandboxed
 * iframe/worker (talking over postMessage) without changing its code.
 */
import type { Component } from 'vue'

export type Permission = 'clipboard' | 'storage' | 'network'

/** Shape of a plugin's `toolbelt.json`. */
export interface PluginManifest {
  id: string
  name: string
  version: string
  main: string
  description?: string
  /** Two-letter tile shown in the bar, e.g. "JW". */
  icon?: string
  permissions: Permission[]
}

/** Where the input came from. */
export type InputSource = 'typed' | 'paste' | 'clipboard'

export interface DetectContext {
  source: InputSource
}

/** What happens when the user presses ↵ on a match. */
export type MatchAction =
  /** Copy `value` to the clipboard and hide the bar. */
  | { type: 'copy'; value: string }
  /** Expand into this plugin's view. `payload` must be structured-cloneable. */
  | { type: 'open'; payload?: unknown }

export type Tone = 'neutral' | 'success' | 'warning' | 'danger'

/** One result row in the smart bar. */
export interface Match {
  /** 0..1. The bar sorts by score (desc); ties go to built-ins. */
  score: number
  title: string
  subtitle?: string
  /** Colour hint for the subtitle dot (e.g. valid/expired). */
  tone?: Tone
  /** Small inline answer on the right, e.g. "= 518,400". */
  preview?: string
  /** Short type badge in the input, e.g. "JWT". */
  badge?: string
  /** Chips like `Removed "Bearer " prefix`. */
  chips?: string[]
  /** Optional 3×3 identicon cells (9 colour indexes 0..5, -1 = empty). */
  identicon?: number[]
  /** Label for the ↵ hint, e.g. "Open", "Copy". */
  actionLabel?: string
  action: MatchAction
}

/** Per-plugin, namespaced persistent key/value storage. Values must be JSON-serialisable. */
export interface PluginStorage {
  get<T = unknown>(key: string): Promise<T | undefined>
  set(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<void>
  keys(): Promise<string[]>
}

export interface PluginClipboard {
  readText(): Promise<string>
  writeText(text: string): Promise<void>
}

export interface PluginUi {
  /** Brief confirmation toast, e.g. "Copied payload". */
  toast(message: string): Promise<void>
  /** Leave the view and return to the smart bar. */
  back(): Promise<void>
  /** Hide the whole app window. */
  hide(): Promise<void>
}

/** Everything the host offers a plugin. Capabilities missing a permission reject. */
export interface HostApi {
  readonly pluginId: string
  storage: PluginStorage
  clipboard: PluginClipboard
  ui: PluginUi
}

/** Props the host passes to a plugin's view component. */
export interface PluginViewProps {
  host: HostApi
  /** The `payload` from the `open` action that launched the view (if any). */
  payload?: unknown
}

export interface ToolbeltPlugin {
  manifest: PluginManifest
  /** Inspect bar input. Return null/[] when this plugin has nothing to offer. */
  detect(
    input: string,
    ctx: DetectContext,
    host: HostApi,
  ): Match | Match[] | null | Promise<Match | Match[] | null>
  /** Rows for the empty bar's "Recent" group. */
  recent?(host: HostApi): Promise<Match[]>
  /**
   * Full tool window opened by an `open` action. Built-in plugins provide a
   * Vue component (receives `PluginViewProps`). External plugins will later
   * provide an HTML entry rendered in a sandboxed iframe instead.
   */
  view?: () => Promise<Component | { default: Component }>
}

/** Identity helper for authoring plugins with full type inference. */
export function definePlugin(plugin: ToolbeltPlugin): ToolbeltPlugin {
  return plugin
}
