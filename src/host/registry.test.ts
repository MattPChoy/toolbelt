import { describe, expect, it, vi } from 'vitest'
import type { HostApi, Match, ToolbeltPlugin } from '@toolbelt/api'
import { detectAll, recentAll } from './registry'

const host = {} as HostApi
const m = (title: string, score: number): Match => ({ title, score, action: { type: 'open' } })
const fake = (
  id: string,
  detect: ToolbeltPlugin['detect'],
  recent?: ToolbeltPlugin['recent'],
): ToolbeltPlugin => ({
  manifest: { id, name: id, version: '1', main: 'x', permissions: [] },
  detect,
  recent,
})

describe('detectAll', () => {
  it('sorts by score descending', async () => {
    const list = [
      fake('a', () => m('a', 0.4)),
      fake('b', () => m('b', 0.9)),
      fake('c', () => [m('c1', 0.6), m('c2', 0.95)]),
    ]
    const res = await detectAll('x', { source: 'typed' }, () => host, list)
    expect(res.map((r) => r.match.title)).toEqual(['c2', 'b', 'c1', 'a'])
  })

  it('breaks ties by registry order', async () => {
    const list = [
      fake('a', () => m('a', 0.5)),
      fake('b', async () => m('b', 0.5)),
      fake('c', () => m('c', 0.5)),
    ]
    const res = await detectAll('x', { source: 'typed' }, () => host, list)
    expect(res.map((r) => r.plugin.manifest.id)).toEqual(['a', 'b', 'c'])
  })

  it('isolates throwing and rejecting plugins, and ignores null', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const list = [
      fake('boom', () => {
        throw new Error('x')
      }),
      fake('rej', () => Promise.reject(new Error('y'))),
      fake('none', () => null),
      fake('ok', () => m('ok', 0.3)),
    ]
    const res = await detectAll('x', { source: 'typed' }, () => host, list)
    expect(res.map((r) => r.match.title)).toEqual(['ok'])
    expect(warn).toHaveBeenCalledTimes(2)
    warn.mockRestore()
  })
})

describe('recentAll', () => {
  it('caps at the limit and survives broken plugins', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const list = [
      fake(
        'bad',
        () => null,
        () => Promise.reject(new Error('z')),
      ),
      fake(
        'a',
        () => null,
        async () => [m('1', 0), m('2', 0), m('3', 0)],
      ),
      fake(
        'b',
        () => null,
        async () => [m('4', 0), m('5', 0), m('6', 0)],
      ),
    ]
    const res = await recentAll(() => host, 5, list)
    expect(res.map((r) => r.match.title)).toEqual(['1', '2', '3', '4', '5'])
    warn.mockRestore()
  })
})
