import { inTauri } from './hostApi'

const BAR_W = 680
const TOOL_W = 1000
const TOOL_H = 704
const TOOL_MIN_W = 720
const TOOL_MIN_H = 480
const SETTINGS_H = 320 // matches --size-settings-height
const TOP_FRACTION = 0.22

type Mode = 'bar' | 'tool' | 'settings'
let mode: Mode = 'bar'
let barEl: HTMLElement | null = null
let lastHeight = 0
let toolSize = { w: TOOL_W, h: TOOL_H }
let chain: Promise<unknown> = Promise.resolve()

/** Serialise window operations so resize/position calls never interleave. */
function enqueue(fn: () => Promise<void>): Promise<void> {
  const run = chain.then(fn).catch((e) => console.warn('[toolbelt] window op failed', e))
  chain = run
  return run
}

async function tauriWin() {
  const { getCurrentWindow } = await import('@tauri-apps/api/window')
  return getCurrentWindow()
}

function barHeight(): number {
  return barEl ? Math.ceil(barEl.getBoundingClientRect().height) : lastHeight
}

async function sizeBar(h: number) {
  const { LogicalSize } = await import('@tauri-apps/api/dpi')
  await (await tauriWin()).setSize(new LogicalSize(BAR_W, h))
}

/** Track the bar's content height and keep the native window in step. */
export function observeBar(el: HTMLElement): () => void {
  barEl = el
  if (!inTauri() || typeof ResizeObserver === 'undefined') return () => {}
  const ro = new ResizeObserver(() => {
    const h = barHeight()
    if (mode !== 'bar' || h <= 0 || h === lastHeight) return
    lastHeight = h
    void enqueue(() => sizeBar(h))
  })
  ro.observe(el)
  return () => ro.disconnect()
}

type Win = Awaited<ReturnType<typeof tauriWin>>

/** Remember the user's tool-window size before leaving tool mode. */
async function saveToolSize(win: Win) {
  const [inner, scale] = await Promise.all([win.innerSize(), win.scaleFactor()])
  toolSize = { w: Math.round(inner.width / scale), h: Math.round(inner.height / scale) }
}

/** Fixed, bar-width window placed where the bar sits on the current monitor. */
async function placeLikeBar(win: Win, h: number) {
  const { LogicalPosition } = await import('@tauri-apps/api/dpi')
  const { currentMonitor } = await import('@tauri-apps/api/window')
  await win.setResizable(false)
  await win.setMinSize(null)
  await sizeBar(h)
  const mon = await currentMonitor()
  if (!mon) return
  const s = mon.scaleFactor
  const x = mon.position.x / s + (mon.size.width / s - BAR_W) / 2
  const y = mon.position.y / s + (mon.size.height / s) * TOP_FRACTION
  await win.setPosition(new LogicalPosition(Math.round(x), Math.round(y)))
}

export function enterBarMode(): Promise<void> {
  const wasTool = mode === 'tool'
  mode = 'bar'
  if (!inTauri()) return Promise.resolve()
  return enqueue(async () => {
    const h = barHeight() || lastHeight || 56
    lastHeight = h
    const win = await tauriWin()
    if (wasTool) await saveToolSize(win)
    await placeLikeBar(win, h)
  })
}

export function enterSettingsMode(): Promise<void> {
  const wasTool = mode === 'tool'
  mode = 'settings'
  if (!inTauri()) return Promise.resolve()
  return enqueue(async () => {
    const win = await tauriWin()
    if (wasTool) await saveToolSize(win)
    await placeLikeBar(win, SETTINGS_H)
  })
}

export function enterToolMode(): Promise<void> {
  mode = 'tool'
  if (!inTauri()) return Promise.resolve()
  return enqueue(async () => {
    const { LogicalSize } = await import('@tauri-apps/api/dpi')
    const win = await tauriWin()
    await win.setResizable(true)
    await win.setMinSize(new LogicalSize(TOOL_MIN_W, TOOL_MIN_H))
    await win.setSize(new LogicalSize(toolSize.w, toolSize.h))
    await win.center()
  })
}

export function hideWindow(): Promise<void> {
  if (!inTauri()) return Promise.resolve()
  return enqueue(async () => {
    await (await tauriWin()).hide()
  })
}

async function listenFor(event: string, cb: () => void): Promise<() => void> {
  if (!inTauri()) return () => {}
  const { listen } = await import('@tauri-apps/api/event')
  return listen(event, cb)
}

/** Rust emits `toolbelt://summon` each time the hotkey shows the window. */
export const onSummon = (cb: () => void) => listenFor('toolbelt://summon', cb)

/** Rust emits `toolbelt://settings` when the tray's "Settings…" item is chosen. */
export const onOpenSettings = (cb: () => void) => listenFor('toolbelt://settings', cb)
