import { inTauri } from './hostApi'

/**
 * Accelerators use the Rust `global-hotkey` format, always written as
 * `Ctrl+Alt+Shift+Super+<code>` where `<code>` is a `KeyboardEvent.code`
 * name, e.g. `Ctrl+Space` or `Ctrl+Shift+KeyK`.
 */
export type Platform = 'mac' | 'windows' | 'other'

export interface ShortcutInfo {
  current: string
  default: string
}

/** Rust owns the global shortcut; this is the page's view of it. */
export interface ShortcutBackend {
  get(): Promise<ShortcutInfo>
  /** Resolves to the saved accelerator; rejects with a human-readable Error. */
  set(accelerator: string): Promise<string>
  /** Release the hotkey while a new one is being recorded. */
  suspend(): Promise<void>
  /** Re-register the current hotkey. Idempotent. */
  resume(): Promise<void>
}

/** Same rule as main.ts, which tags Windows (or dev `?platform=windows`) on <html>. */
export function currentPlatform(): Platform {
  if (typeof document !== 'undefined') {
    if (document.documentElement.classList.contains('platform-windows')) return 'windows'
  }
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent
  if (ua.includes('Windows')) return 'windows'
  if (ua.includes('Mac')) return 'mac'
  return 'other'
}

export function defaultAccelerator(platform: Platform): string {
  return platform === 'windows' ? 'Ctrl+Space' : 'Alt+Space'
}

const range = (prefix: string, from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `${prefix}${from + i}`)

/** Main keys the Rust parser accepts (by `KeyboardEvent.code`). Escape is kept for cancel. */
const KEYS = new Set([
  ...Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', (c) => `Key${c}`),
  ...range('Digit', 0, 9),
  ...range('Numpad', 0, 9),
  ...range('F', 1, 24),
  'Backquote',
  'Backslash',
  'BracketLeft',
  'BracketRight',
  'Comma',
  'Equal',
  'Minus',
  'Period',
  'Quote',
  'Semicolon',
  'Slash',
  'Space',
  'Enter',
  'Tab',
  'Backspace',
  'Delete',
  'Insert',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Pause',
  'PrintScreen',
  'NumpadAdd',
  'NumpadSubtract',
  'NumpadMultiply',
  'NumpadDivide',
  'NumpadDecimal',
  'NumpadEnter',
  'NumpadEqual',
])

type ModifierState = Pick<KeyboardEvent, 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>

/** Held modifiers in accelerator order and names. */
export function modifiersFromEvent(e: ModifierState): string[] {
  const out: string[] = []
  if (e.ctrlKey) out.push('Ctrl')
  if (e.altKey) out.push('Alt')
  if (e.shiftKey) out.push('Shift')
  if (e.metaKey) out.push('Super')
  return out
}

/**
 * The accelerator for a key press, or null while it is not (yet) a usable
 * global shortcut: a lone modifier, Shift without Ctrl/Alt/Meta, or a key the
 * Rust side cannot register.
 */
export function acceleratorFromEvent(
  e: ModifierState & Pick<KeyboardEvent, 'code'>,
): string | null {
  if (!e.ctrlKey && !e.altKey && !e.metaKey) return null
  if (!KEYS.has(e.code)) return null
  return [...modifiersFromEvent(e), e.code].join('+')
}

const MAC_MODS: Record<string, string> = { Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Super: '⌘' }
const PUNCT: Record<string, string> = {
  Backquote: '`',
  Backslash: '\\',
  BracketLeft: '[',
  BracketRight: ']',
  Comma: ',',
  Equal: '=',
  Minus: '-',
  Period: '.',
  Quote: "'",
  Semicolon: ';',
  Slash: '/',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  PageUp: 'Page Up',
  PageDown: 'Page Down',
  PrintScreen: 'Print Screen',
  NumpadAdd: 'Num +',
  NumpadSubtract: 'Num -',
  NumpadMultiply: 'Num *',
  NumpadDivide: 'Num /',
  NumpadDecimal: 'Num .',
  NumpadEnter: 'Num Enter',
  NumpadEqual: 'Num =',
}

function keyLabel(code: string): string {
  if (PUNCT[code]) return PUNCT[code]
  const m = /^(?:Key|Digit)(.)$/.exec(code) ?? /^Numpad(\d)$/.exec(code)
  if (m) return code.startsWith('Numpad') ? `Num ${m[1]}` : m[1]!
  return code
}

/** Keycap labels for an accelerator, e.g. `['Ctrl', 'Space']` or `['⌥', 'Space']`. */
export function formatAccelerator(accelerator: string, platform: Platform): string[] {
  return accelerator
    .split('+')
    .filter(Boolean)
    .map((part) => {
      if (platform === 'mac' && MAC_MODS[part]) return MAC_MODS[part]
      if (part === 'Super') return platform === 'windows' ? 'Win' : 'Super'
      if (part in MAC_MODS) return part
      return keyLabel(part)
    })
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core')
  try {
    return await invoke<T>(cmd, args)
  } catch (e) {
    throw new Error(message(e), { cause: e })
  }
}

export const tauriBackend: ShortcutBackend = {
  get: () => call<ShortcutInfo>('get_shortcut'),
  set: (accelerator) => call<string>('set_shortcut', { accelerator }),
  suspend: () => call<void>('suspend_shortcut'),
  resume: () => call<void>('resume_shortcut'),
}

const STORAGE_KEY = 'toolbelt:settings:shortcut'

/** Browser fallback: no real hotkey, just a remembered value so the page works. */
export function localBackend(
  storage: Storage = localStorage,
  platform: Platform = currentPlatform(),
): ShortcutBackend {
  const def = defaultAccelerator(platform)
  return {
    async get() {
      return { current: storage.getItem(STORAGE_KEY) ?? def, default: def }
    },
    async set(accelerator) {
      if (accelerator === def) storage.removeItem(STORAGE_KEY)
      else storage.setItem(STORAGE_KEY, accelerator)
      return accelerator
    },
    async suspend() {},
    async resume() {},
  }
}

export function shortcutBackend(): ShortcutBackend {
  return inTauri() ? tauriBackend : localBackend()
}
