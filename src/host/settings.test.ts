import { describe, expect, it } from 'vitest'
import {
  acceleratorFromEvent,
  defaultAccelerator,
  formatAccelerator,
  localBackend,
  modifiersFromEvent,
} from './settings'

const key = (
  code: string,
  mods: Partial<Record<'ctrl' | 'alt' | 'shift' | 'meta', boolean>> = {},
) => ({
  code,
  ctrlKey: !!mods.ctrl,
  altKey: !!mods.alt,
  shiftKey: !!mods.shift,
  metaKey: !!mods.meta,
})

describe('acceleratorFromEvent', () => {
  it('keeps recording while only modifiers are held', () => {
    expect(acceleratorFromEvent(key('ControlLeft', { ctrl: true }))).toBeNull()
    expect(acceleratorFromEvent(key('AltRight', { alt: true }))).toBeNull()
    expect(acceleratorFromEvent(key('MetaLeft', { meta: true }))).toBeNull()
    expect(acceleratorFromEvent(key('ShiftLeft', { ctrl: true, shift: true }))).toBeNull()
  })
  it('builds accelerators from the physical key', () => {
    expect(acceleratorFromEvent(key('Space', { ctrl: true }))).toBe('Ctrl+Space')
    expect(acceleratorFromEvent(key('Space', { alt: true }))).toBe('Alt+Space')
    expect(acceleratorFromEvent(key('KeyK', { ctrl: true, shift: true }))).toBe('Ctrl+Shift+KeyK')
    expect(acceleratorFromEvent(key('Digit1', { alt: true }))).toBe('Alt+Digit1')
    expect(acceleratorFromEvent(key('F5', { ctrl: true, alt: true }))).toBe('Ctrl+Alt+F5')
  })
  it('maps Meta to Super', () => {
    expect(acceleratorFromEvent(key('Space', { meta: true }))).toBe('Super+Space')
    expect(acceleratorFromEvent(key('KeyJ', { meta: true, shift: true }))).toBe('Shift+Super+KeyJ')
  })
  it('rejects Shift alone or no modifier', () => {
    expect(acceleratorFromEvent(key('KeyK', { shift: true }))).toBeNull()
    expect(acceleratorFromEvent(key('Space', { shift: true }))).toBeNull()
    expect(acceleratorFromEvent(key('KeyK'))).toBeNull()
  })
  it('rejects keys the Rust side cannot register', () => {
    expect(acceleratorFromEvent(key('Escape', { ctrl: true }))).toBeNull()
    expect(acceleratorFromEvent(key('IntlBackslash', { ctrl: true }))).toBeNull()
    expect(acceleratorFromEvent(key('', { ctrl: true }))).toBeNull()
  })
  it('lists held modifiers in accelerator order', () => {
    expect(modifiersFromEvent(key('x', { meta: true, shift: true, ctrl: true }))).toEqual([
      'Ctrl',
      'Shift',
      'Super',
    ])
  })
})

describe('formatAccelerator', () => {
  it('uses names on Windows', () => {
    expect(formatAccelerator('Ctrl+Space', 'windows')).toEqual(['Ctrl', 'Space'])
    expect(formatAccelerator('Ctrl+Shift+Super+KeyK', 'windows')).toEqual([
      'Ctrl',
      'Shift',
      'Win',
      'K',
    ])
    expect(formatAccelerator('Alt+Digit1', 'windows')).toEqual(['Alt', '1'])
    expect(formatAccelerator('Ctrl+Comma', 'other')).toEqual(['Ctrl', ','])
    expect(formatAccelerator('Ctrl+Numpad5', 'other')).toEqual(['Ctrl', 'Num 5'])
  })
  it('uses symbols on macOS', () => {
    expect(formatAccelerator('Alt+Space', 'mac')).toEqual(['⌥', 'Space'])
    expect(formatAccelerator('Ctrl+Alt+Shift+Super+ArrowUp', 'mac')).toEqual([
      '⌃',
      '⌥',
      '⇧',
      '⌘',
      '↑',
    ])
  })
  it('is empty for an empty accelerator', () => {
    expect(formatAccelerator('', 'mac')).toEqual([])
  })
})

function memStorage(): Storage {
  const m = new Map<string, string>()
  return {
    get length() {
      return m.size
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, v),
  }
}

describe('local fallback', () => {
  it('defaults per platform', async () => {
    expect(defaultAccelerator('windows')).toBe('Ctrl+Space')
    expect(defaultAccelerator('mac')).toBe('Alt+Space')
    expect(defaultAccelerator('other')).toBe('Alt+Space')
    expect(await localBackend(memStorage(), 'windows').get()).toEqual({
      current: 'Ctrl+Space',
      default: 'Ctrl+Space',
    })
    expect(await localBackend(memStorage(), 'mac').get()).toEqual({
      current: 'Alt+Space',
      default: 'Alt+Space',
    })
  })
  it('sets and resets', async () => {
    const storage = memStorage()
    const b = localBackend(storage, 'windows')
    expect(await b.set('Ctrl+Shift+KeyK')).toBe('Ctrl+Shift+KeyK')
    expect((await localBackend(storage, 'windows').get()).current).toBe('Ctrl+Shift+KeyK')
    await b.set('Ctrl+Space')
    expect((await b.get()).current).toBe('Ctrl+Space')
    expect(storage.length).toBe(0)
  })
})
