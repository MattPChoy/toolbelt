import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PluginManifest } from '@toolbelt/api'
import { createHostApi } from './hostApi'

const manifest = (id: string, permissions: PluginManifest['permissions']): PluginManifest => ({
  id,
  name: id,
  version: '1',
  main: 'x',
  permissions,
})
const hooks = { toast: vi.fn(), back: vi.fn(), hide: vi.fn() }

beforeEach(() => localStorage.clear())

describe('permissions', () => {
  it('rejects storage without the permission', async () => {
    const h = createHostApi(manifest('p', []), hooks)
    await expect(h.storage.get('k')).rejects.toThrow(/"storage" permission/)
    await expect(h.storage.set('k', 1)).rejects.toThrow(/storage/)
    await expect(h.storage.keys()).rejects.toThrow(/storage/)
  })
  it('rejects clipboard without the permission', async () => {
    const h = createHostApi(manifest('p', ['storage']), hooks)
    await expect(h.clipboard.readText()).rejects.toThrow(/"clipboard" permission/)
    await expect(h.clipboard.writeText('x')).rejects.toThrow(/clipboard/)
  })
  it('routes clipboard through navigator when permitted', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const h = createHostApi(manifest('p', ['clipboard']), hooks)
    await h.clipboard.writeText('hi')
    expect(writeText).toHaveBeenCalledWith('hi')
  })
  it('ui hooks always work', async () => {
    const h = createHostApi(manifest('p', []), hooks)
    await h.ui.toast('t')
    await h.ui.back()
    await h.ui.hide()
    expect(hooks.toast).toHaveBeenCalledWith('t')
    expect(hooks.back).toHaveBeenCalled()
    expect(hooks.hide).toHaveBeenCalled()
  })
})

describe('localStorage fallback', () => {
  it('namespaces keys per plugin', async () => {
    const a = createHostApi(manifest('a', ['storage']), hooks)
    const b = createHostApi(manifest('b', ['storage']), hooks)
    await a.storage.set('k', { n: 1 })
    expect(localStorage.getItem('toolbelt:a:k')).toBe('{"n":1}')
    expect(await a.storage.get('k')).toEqual({ n: 1 })
    expect(await b.storage.get('k')).toBeUndefined()
    await b.storage.set('z', 2)
    expect(await a.storage.keys()).toEqual(['k'])
    await a.storage.delete('k')
    expect(await a.storage.get('k')).toBeUndefined()
    expect(await b.storage.keys()).toEqual(['z'])
  })
})
