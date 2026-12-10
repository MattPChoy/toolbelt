import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import type { HostApi, Match, ToolbeltPlugin } from '@toolbelt/api'
import SmartBar from './SmartBar.vue'

const state = vi.hoisted(() => ({
  override: null as unknown[] | null,
  clipboard: '',
}))

vi.mock('./registry', async (orig) => {
  const m = await orig<typeof import('./registry')>()
  return {
    ...m,
    detectAll: (...a: Parameters<typeof m.detectAll>) =>
      m.detectAll(a[0], a[1], a[2], (state.override as ToolbeltPlugin[] | null) ?? m.plugins),
    recentAll: (...a: Parameters<typeof m.recentAll>) =>
      m.recentAll(a[0], a[1], (state.override as ToolbeltPlugin[] | null) ?? m.plugins),
  }
})
vi.mock('./hostApi', async (orig) => ({
  ...(await orig<typeof import('./hostApi')>()),
  readClipboardText: async () => state.clipboard,
  writeClipboardText: async () => {},
}))

const JWT =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeJKKF2QT4fwpMeJf36POk6yJV_adQssw5c'
const JWT2 =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyXzhmMmExYyIsIm5hbWUiOiJBZGEgTG92ZWxhY2UifQ.8qwiWsL6jm8kXwkstGk8TGFw_E7P_xHjeQ36Jqgy6uo'
const BROKEN = 'eyJhbGciOiJub3QtYS1qd3QifQ'

const host = () => ({}) as HostApi
const tick = () => new Promise((r) => setTimeout(r, 0))
const wrappers: VueWrapper[] = []

function fake(
  id: string,
  detect: (input: string) => Match | Match[] | null | Promise<Match | null>,
) {
  return { manifest: { id, name: id, icon: 'F' }, detect } as unknown as ToolbeltPlugin
}

function make() {
  const w = mount(SmartBar, { props: { hostFor: host }, attachTo: document.body })
  wrappers.push(w)
  return w
}

async function paste(w: VueWrapper, text: string) {
  const input = w.find('input')
  const el = input.element as HTMLInputElement
  el.value = text
  await input.trigger('paste')
  await input.trigger('input')
}

async function settleRows(w: VueWrapper, n: number) {
  await vi.waitFor(() => expect(w.findAll('[role="option"]')).toHaveLength(n), { timeout: 5000 })
}

afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount())
  state.override = null
  state.clipboard = ''
})

describe('SmartBar auto-open on paste', () => {
  it('opens the tool when one JWT is pasted', async () => {
    const w = make()
    await paste(w, JWT)
    await vi.waitFor(() => expect(w.emitted('open')).toHaveLength(1), { timeout: 5000 })
    const [plugin, payload] = w.emitted('open')![0] as [ToolbeltPlugin, { token: string }]
    expect(plugin.manifest.id).toBe('jwt-decode')
    expect(JSON.stringify(payload)).toContain(JWT)
  })

  it('does not open when the JWT is typed; Enter still opens it', async () => {
    const w = make()
    const input = w.find('input')
    await input.setValue(JWT)
    await settleRows(w, 1)
    expect(w.emitted('open')).toBeUndefined()
    await input.trigger('keydown', { key: 'Enter' })
    expect(w.emitted('open')).toHaveLength(1)
  })

  it('does not open when the paste holds two JWTs', async () => {
    const w = make()
    await paste(w, `${JWT} ${JWT2}`)
    await vi.waitFor(() => expect(w.findAll('[role="option"]').length).toBeGreaterThan(1), {
      timeout: 5000,
    })
    await tick()
    expect(w.emitted('open')).toBeUndefined()
  })

  it('opens for a broken JWT-like paste (score 0.6)', async () => {
    const w = make()
    await paste(w, BROKEN)
    await vi.waitFor(() => expect(w.emitted('open')).toHaveLength(1), { timeout: 5000 })
  })

  it('does nothing for plain text', async () => {
    const w = make()
    await paste(w, 'hello world')
    await tick()
    await tick()
    expect(w.emitted('open')).toBeUndefined()
    expect(w.findAll('[role="option"]')).toHaveLength(0)
  })

  it('never auto-runs a single copy match', async () => {
    state.override = [
      fake('c', () => ({ score: 0.99, title: 'Copy it', action: { type: 'copy', value: 'x' } })),
    ]
    const w = make()
    await paste(w, 'anything')
    await settleRows(w, 1)
    await tick()
    expect(w.emitted('open')).toBeUndefined()
    expect(w.emitted('copied')).toBeUndefined()
    expect(w.emitted('hide')).toBeUndefined()
  })

  it('ignores a single open match below the score floor', async () => {
    state.override = [fake('l', () => ({ score: 0.59, title: 'Low', action: { type: 'open' } }))]
    const w = make()
    await paste(w, 'anything')
    await settleRows(w, 1)
    await tick()
    expect(w.emitted('open')).toBeUndefined()
  })

  it('a stale paste run does not open anything', async () => {
    let release!: (m: Match | null) => void
    const slow = new Promise<Match | null>((r) => (release = r))
    state.override = [fake('s', (input) => (input === 'first' ? slow : null))]
    const w = make()
    await paste(w, 'first')
    await paste(w, 'second')
    await tick()
    release({ score: 0.95, title: 'Late', action: { type: 'open' } })
    await tick()
    await tick()
    expect(w.emitted('open')).toBeUndefined()
  })

  it('does not reopen after reset() and refreshSuggestions()', async () => {
    state.clipboard = JWT
    const w = make()
    await paste(w, JWT)
    await vi.waitFor(() => expect(w.emitted('open')).toHaveLength(1), { timeout: 5000 })
    const vm = w.vm as unknown as { reset(): void; refreshSuggestions(): Promise<void> }
    vm.reset()
    await vm.refreshSuggestions()
    await settleRows(w, 1)
    await tick()
    expect(w.emitted('open')).toHaveLength(1)
  })
})
