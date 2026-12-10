import { describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import SettingsView from './SettingsView.vue'
import type { ShortcutBackend } from './settings'

function fakeBackend(opts: { current?: string; fail?: string } = {}) {
  let current = opts.current ?? 'Ctrl+Space'
  const backend = {
    get: vi.fn(async () => ({ current, default: 'Ctrl+Space' })),
    set: vi.fn(async (acc: string) => {
      if (opts.fail) throw new Error(opts.fail)
      current = acc
      return acc
    }),
    suspend: vi.fn(async () => {}),
    resume: vi.fn(async () => {}),
  } satisfies ShortcutBackend
  return backend
}

async function mountView(backend: ShortcutBackend) {
  const w = mount(SettingsView, {
    props: { backend, platform: 'windows' },
    attachTo: document.body,
  })
  await flushPromises()
  return w
}

const keycaps = (w: Awaited<ReturnType<typeof mountView>>) =>
  w.findAll('.keys kbd').map((k) => k.text())
const button = (w: Awaited<ReturnType<typeof mountView>>, label: string) =>
  w.findAll('button').find((b) => b.text() === label)!

function press(type: 'keydown' | 'keyup', init: KeyboardEventInit) {
  const ev = new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init })
  document.body.dispatchEvent(ev)
  return ev
}

async function record(init: KeyboardEventInit) {
  press('keydown', init)
  press('keyup', init)
  await flushPromises()
}

describe('SettingsView', () => {
  it('shows the current shortcut', async () => {
    const w = await mountView(fakeBackend({ current: 'Ctrl+Shift+KeyK' }))
    expect(w.text()).toContain('Global hotkey')
    expect(keycaps(w)).toEqual(['Ctrl', 'Shift', 'K'])
    expect(button(w, 'Reset to default').attributes('disabled')).toBeUndefined()
    w.unmount()
  })

  it('Record starts recording and suspends the hotkey', async () => {
    const b = fakeBackend()
    const w = await mountView(b)
    await button(w, 'Record new shortcut').trigger('click')
    await flushPromises()
    expect(b.suspend).toHaveBeenCalledTimes(1)
    expect(w.text()).toContain('Press the new shortcut')
    expect(button(w, 'Cancel')).toBeTruthy()
    w.unmount()
  })

  it('Esc cancels recording only, and swallows the key', async () => {
    const b = fakeBackend()
    const w = await mountView(b)
    await button(w, 'Record new shortcut').trigger('click')
    await flushPromises()
    const seen = vi.fn()
    document.addEventListener('keydown', seen)
    const ev = press('keydown', { key: 'Escape', code: 'Escape' })
    await flushPromises()
    document.removeEventListener('keydown', seen)
    expect(ev.defaultPrevented).toBe(true)
    expect(seen).not.toHaveBeenCalled()
    expect(w.emitted('back')).toBeUndefined()
    expect(b.resume).toHaveBeenCalledTimes(1)
    expect(b.set).not.toHaveBeenCalled()
    expect(keycaps(w)).toEqual(['Ctrl', 'Space'])
    // Not recording any more: the next Esc goes back.
    press('keydown', { key: 'Escape', code: 'Escape' })
    expect(w.emitted('back')).toHaveLength(1)
    w.unmount()
  })

  it('a valid combo saves on release and shows the new keycaps', async () => {
    const b = fakeBackend()
    const w = await mountView(b)
    await button(w, 'Record new shortcut').trigger('click')
    await flushPromises()
    // A lone modifier keeps recording.
    await record({ key: 'Control', code: 'ControlLeft', ctrlKey: true })
    expect(b.set).not.toHaveBeenCalled()
    await record({ key: 'K', code: 'KeyK', ctrlKey: true, shiftKey: true })
    expect(b.set).toHaveBeenCalledWith('Ctrl+Shift+KeyK')
    expect(keycaps(w)).toEqual(['Ctrl', 'Shift', 'K'])
    expect(w.find('[role="status"]').text()).toBe('Shortcut saved.')
    expect(b.resume).toHaveBeenCalledTimes(1)
    w.unmount()
  })

  it('a failing set shows the error and keeps the old shortcut', async () => {
    const b = fakeBackend({ fail: 'Couldn’t use Ctrl+KeyJ. Another app may already be using it.' })
    const w = await mountView(b)
    await button(w, 'Record new shortcut').trigger('click')
    await flushPromises()
    await record({ key: 'j', code: 'KeyJ', ctrlKey: true })
    expect(w.find('[role="alert"]').text()).toContain('Another app may already be using it')
    expect(keycaps(w)).toEqual(['Ctrl', 'Space'])
    expect(b.resume).toHaveBeenCalledTimes(1)
    expect(button(w, 'Record new shortcut')).toBeTruthy()
    w.unmount()
  })

  it('resumes on Cancel, window blur and unmount', async () => {
    const b = fakeBackend()
    const w = await mountView(b)
    await button(w, 'Record new shortcut').trigger('click')
    await flushPromises()
    await button(w, 'Cancel').trigger('click')
    await flushPromises()
    expect(b.resume).toHaveBeenCalledTimes(1)

    await button(w, 'Record new shortcut').trigger('click')
    await flushPromises()
    window.dispatchEvent(new Event('blur'))
    await flushPromises()
    expect(b.resume).toHaveBeenCalledTimes(2)

    await button(w, 'Record new shortcut').trigger('click')
    await flushPromises()
    w.unmount()
    expect(b.resume).toHaveBeenCalledTimes(3)
  })

  it('Reset restores the default', async () => {
    const b = fakeBackend({ current: 'Alt+KeyK' })
    const w = await mountView(b)
    await button(w, 'Reset to default').trigger('click')
    await flushPromises()
    expect(b.set).toHaveBeenCalledWith('Ctrl+Space')
    expect(keycaps(w)).toEqual(['Ctrl', 'Space'])
    expect(button(w, 'Reset to default').attributes('disabled')).toBeDefined()
    w.unmount()
  })

  it('Back button and Esc emit back when not recording', async () => {
    const w = await mountView(fakeBackend())
    await button(w, '← Toolbelt').trigger('click')
    press('keydown', { key: 'Escape' })
    expect(w.emitted('back')).toHaveLength(2)
    w.unmount()
  })
})
