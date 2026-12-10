import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import type { HostApi, ToolbeltPlugin } from '@toolbelt/api'
import ToolFrame from './ToolFrame.vue'
import SmartBar from './SmartBar.vue'
import jwtDecode from '../../plugins/jwt-decode/index'

const FieldView = defineComponent({ render: () => h('input', { class: 'f' }) })
const plugin = {
  manifest: { id: 't', name: 'Test', icon: 'T' },
  view: async () => ({ default: FieldView }),
  detect: () => null,
} as unknown as ToolbeltPlugin

const settle = () => new Promise((r) => setTimeout(r, 20))
function esc(target: EventTarget = document.body, prevent = false) {
  const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  if (prevent) ev.preventDefault()
  target.dispatchEvent(ev)
  return ev
}
async function mountFrame() {
  const w = mount(ToolFrame, {
    props: { plugin, host: {} as HostApi, toast: null },
    attachTo: document.body,
  })
  await settle()
  return w
}

describe('ToolFrame Esc', () => {
  it('hides (not back) when focus is outside a field', async () => {
    const w = await mountFrame()
    esc()
    expect(w.emitted('hide')).toHaveLength(1)
    expect(w.emitted('back')).toBeUndefined()
    w.unmount()
  })
  it('first Esc in a field only blurs it; the second hides', async () => {
    const w = await mountFrame()
    const input = w.find('input').element as HTMLInputElement
    input.focus()
    expect(document.activeElement).toBe(input)
    const ev = esc(input)
    expect(ev.defaultPrevented).toBe(true)
    expect(document.activeElement).not.toBe(input)
    expect(w.emitted('hide')).toBeUndefined()
    expect(w.emitted('back')).toBeUndefined()
    esc(document.body)
    expect(w.emitted('hide')).toHaveLength(1)
    w.unmount()
  })
  it('ignores an Esc that was already handled', async () => {
    const w = await mountFrame()
    esc(document.body, true)
    expect(w.emitted('hide')).toBeUndefined()
    expect(w.emitted('back')).toBeUndefined()
    w.unmount()
  })
  it('the back button emits back', async () => {
    const w = await mountFrame()
    await w.find('button').trigger('click')
    expect(w.emitted('back')).toHaveLength(1)
    expect(w.emitted('hide')).toBeUndefined()
    w.unmount()
  })
})

describe('SmartBar Esc', () => {
  it('hides in one press even with text typed', async () => {
    const w = mount(SmartBar, {
      props: { hostFor: () => ({}) as HostApi },
      attachTo: document.body,
    })
    const input = w.find('input')
    await input.setValue('hello')
    await input.trigger('keydown', { key: 'Escape' })
    expect(w.emitted('hide')).toHaveLength(1)
    w.unmount()
  })
})

const TOKEN =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyXzhmMmExYyIsIm5hbWUiOiJBZGEgTG92ZWxhY2UiLCJlbWFpbCI6ImFkYUBleGFtcGxlLmNvbSIsImlzcyI6Imh0dHBzOi8vYXV0aC5leGFtcGxlLmNvbSIsImF1ZCI6InRvb2xiZWx0LWRlbW8iLCJyb2xlcyI6WyJhZG1pbiIsImRldiJdLCJpYXQiOjE3NjUxODA4MDAsImV4cCI6MTc2NTE4NDQwMH0.8qwiWsL6jm8kXwkstGk8TGFw_E7P_xHjeQ36Jqgy6uo'

function memHost(): HostApi {
  const d = new Map<string, unknown>()
  return {
    storage: {
      get: async (k: string) => (d.has(k) ? structuredClone(d.get(k)) : undefined),
      set: async (k: string, v: unknown) => void d.set(k, structuredClone(v)),
      delete: async (k: string) => void d.delete(k),
      keys: async () => [...d.keys()],
    },
    clipboard: { readText: async () => '', writeText: async () => {} },
    ui: { toast: async () => {}, back: async () => {}, hide: async () => {} },
  } as never
}
async function mountJwt() {
  const w = mount(ToolFrame, {
    props: { plugin: jwtDecode, host: memHost(), payload: { token: TOKEN }, toast: null },
    attachTo: document.body,
  })
  // The real view is a lazy import; wait until it has decoded the token.
  await vi.waitFor(() => expect(w.text()).toContain('Signature not checked'), { timeout: 5000 })
  return w
}

describe('ToolFrame Esc with the real JWT view', () => {
  it('one Esc hides right after a token opens', async () => {
    const w = await mountJwt()
    const el = document.activeElement
    expect(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement).toBe(false)
    esc(el ?? document.body)
    expect(w.emitted('hide')).toHaveLength(1)
    w.unmount()
  })
  it('Esc closes an open Actions menu first; the next Esc hides', async () => {
    const w = await mountJwt()
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }),
    )
    await settle()
    expect(w.find('.pop').exists()).toBe(true)
    esc()
    await settle()
    expect(w.find('.pop').exists()).toBe(false)
    expect(w.emitted('hide')).toBeUndefined()
    esc()
    expect(w.emitted('hide')).toHaveLength(1)
    w.unmount()
  })
  it('Esc closes an open clear-history confirm first; the next Esc hides', async () => {
    const w = await mountJwt()
    await vi.waitFor(() => expect(w.text()).toContain('Clear history…'), { timeout: 5000 })
    const btn = w.findAll('button').find((b) => b.text() === 'Clear history…')!
    await vi.waitFor(() => expect(btn.attributes('disabled')).toBeUndefined(), { timeout: 5000 })
    await btn.trigger('click')
    expect(w.find('[role="alertdialog"]').exists()).toBe(true)
    esc()
    await settle()
    expect(w.find('[role="alertdialog"]').exists()).toBe(false)
    expect(w.emitted('hide')).toBeUndefined()
    expect(btn.attributes('disabled')).toBeUndefined()
    esc()
    expect(w.emitted('hide')).toHaveLength(1)
    w.unmount()
  })
})
