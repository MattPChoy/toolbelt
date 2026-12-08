import { describe, expect, it } from 'vitest'
import type { HostApi, Match, PluginStorage } from '@toolbelt/api'
import plugin from './index'
import { base64UrlEncode } from './core'
import {
  createHistoryStore,
  groupEntries,
  pruneEntries,
  searchEntries,
  upsertEntry,
  type HistoryEntry,
} from './history'

const SAMPLE =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyXzhmMmExYyIsIm5hbWUiOiJBZGEgTG92ZWxhY2UiLCJlbWFpbCI6ImFkYUBleGFtcGxlLmNvbSIsImlzcyI6Imh0dHBzOi8vYXV0aC5leGFtcGxlLmNvbSIsImF1ZCI6InRvb2xiZWx0LWRlbW8iLCJyb2xlcyI6WyJhZG1pbiIsImRldiJdLCJpYXQiOjE3NjUxODA4MDAsImV4cCI6MTc2NTE4NDQwMH0.8qwiWsL6jm8kXwkstGk8TGFw_E7P_xHjeQ36Jqgy6uo'
const mk = (payload: object) =>
  `${base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${base64UrlEncode(JSON.stringify(payload))}.${'A'.repeat(43)}`
const DAY = 86_400_000

function fakeStorage(
  initial: Record<string, unknown> = {},
): PluginStorage & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>(Object.entries(initial))
  return {
    data,
    async get(k: string) {
      return data.has(k) ? structuredClone(data.get(k)) : undefined
    },
    async set(k: string, v: unknown) {
      data.set(k, structuredClone(v))
    },
    async delete(k: string) {
      data.delete(k)
    },
    async keys() {
      return [...data.keys()]
    },
  } as never
}
function fakeHost(storage = fakeStorage()): HostApi {
  return {
    storage,
    clipboard: { readText: async () => '', writeText: async () => {} },
    ui: { toast: async () => {}, back: async () => {}, hide: async () => {} },
  } as never
}
type TestMatch = Omit<Match, 'action'> & { action: { type: string; payload: { token: string } } }
const detect = async (input: string): Promise<TestMatch[] | null> => {
  const r = await plugin.detect(input, { source: 'paste' }, fakeHost())
  return (r == null ? null : Array.isArray(r) ? r : [r]) as TestMatch[] | null
}

describe('detect', () => {
  it('matches a bare token', async () => {
    const m = (await detect(SAMPLE))!
    expect(m).toHaveLength(1)
    expect(m[0]!.title).toMatch(/^Decode /)
    expect(m[0]!.badge).toBe('JWT')
    expect(m[0]!.action).toMatchObject({ type: 'open', payload: { token: SAMPLE } })
    expect(m[0]!.score).toBeCloseTo(0.95)
  })
  it('matches a Bearer token with cleanup chip and lower score', async () => {
    const m = (await detect(`Authorization: Bearer ${SAMPLE}`))!
    expect(m).toHaveLength(1)
    expect(m[0]!.chips?.length).toBeGreaterThan(0)
    expect(m[0]!.score).toBeCloseTo(0.9)
    expect(m[0]!.action.payload.token).toBe(SAMPLE)
  })
  it('returns null for garbage', async () => {
    expect(await detect('hello world')).toBeNull()
  })
  it('returns a match per token for two tokens', async () => {
    const m = (await detect(`${SAMPLE} ${mk({ sub: 'b' })}`))!
    expect(m).toHaveLength(2)
  })
  it('reports a broken JWT-like token as danger', async () => {
    const broken = 'eyJhbGciOiJIUzI1NiJ9.!!!notbase64.sig'
    const m = (await detect(broken))!
    expect(m).toHaveLength(1)
    expect(m[0]!.title).toBe("Can't decode JWT")
    expect(m[0]!.tone).toBe('danger')
    expect(m[0]!.score).toBeCloseTo(0.6)
    expect(m[0]!.action.payload.token).toBe(broken)
  })
})

describe('history', () => {
  it('dedupes by id and bumps openedAt', () => {
    const a = upsertEntry([], SAMPLE, 1000)
    expect(a.existed).toBe(false)
    const b = upsertEntry(a.entries, SAMPLE, 5000)
    expect(b.existed).toBe(true)
    expect(b.entries).toHaveLength(1)
    expect(b.entry.openedAt).toBe(5000)
    expect(b.entry.decodedAt).toBe(1000)
  })

  it('prunes at 30 days but keeps pinned', () => {
    const now = 100 * DAY
    const e = (t: string, age: number, pinned = false): HistoryEntry => ({
      ...upsertEntry([], t, now - age).entry,
      pinned,
    })
    const list = [
      e(mk({ a: 1 }), 1 * DAY),
      e(mk({ a: 2 }), 31 * DAY),
      e(mk({ a: 3 }), 60 * DAY, true),
    ]
    const kept = pruneEntries(list, 30, now)
    expect(kept.map((x) => x.id)).toEqual([list[0]!.id, list[2]!.id])
  })

  it('prunes on load and persists', async () => {
    const now = 100 * DAY
    const old = upsertEntry([], mk({ old: 1 }), now - 40 * DAY).entry
    const fresh = upsertEntry([], mk({ fresh: 1 }), now - DAY).entry
    const storage = fakeStorage({ history: [old, fresh] })
    const store = createHistoryStore(storage, () => now)
    await store.load()
    expect(store.entries.value.map((x) => x.id)).toEqual([fresh.id])
    expect(((await storage.get('history')) as unknown[]).length).toBe(1)
  })

  it('searches title, notes, label and payload', () => {
    let list: HistoryEntry[] = []
    list = upsertEntry(list, SAMPLE, 1).entries
    list = upsertEntry(list, mk({ sub: 'zed', note: 'quux' }), 2).entries
    list = list.map((e) =>
      e.token === SAMPLE ? { ...e, title: 'Prod admin', notes: 'rotate friday' } : e,
    )
    expect(searchEntries(list, 'prod')).toHaveLength(1)
    expect(searchEntries(list, 'friday')).toHaveLength(1)
    expect(searchEntries(list, 'quux')).toHaveLength(1)
    expect(searchEntries(list, 'ada@example')).toHaveLength(1)
    expect(searchEntries(list, 'nomatchhere')).toHaveLength(0)
    expect(searchEntries(list, '')).toHaveLength(2)
  })

  it('groups into Pinned / Today / Yesterday / Earlier', () => {
    const now = new Date(2026, 5, 15, 15, 0, 0).getTime()
    const mkE = (n: number, openedAt: number, pinned = false): HistoryEntry => ({
      ...upsertEntry([], mk({ n }), openedAt).entry,
      pinned,
    })
    const list = [
      mkE(1, now - 60_000),
      mkE(2, new Date(2026, 5, 14, 12).getTime()),
      mkE(3, new Date(2026, 5, 1, 12).getTime()),
      mkE(4, new Date(2026, 5, 1, 12).getTime(), true),
    ]
    const g = groupEntries(list, now)
    expect(g.map((x) => x.name)).toEqual(['Pinned', 'Today', 'Yesterday', 'Earlier'])
    expect(g.every((x) => x.entries.length === 1)).toBe(true)
  })

  it('store upsert reports existed and recent() lists pinned first', async () => {
    const storage = fakeStorage()
    const store = createHistoryStore(storage, () => Date.now())
    await store.load()
    const a = await store.upsert(SAMPLE)
    expect(a.existed).toBe(false)
    expect((await store.upsert(SAMPLE)).existed).toBe(true)
    const other = await store.upsert(
      mk({ sub: 'pinme', exp: Math.floor(Date.now() / 1000) + 3600 }),
    )
    await store.update(other.entry.id, { pinned: true })
    const recent = (await plugin.recent!(fakeHost(storage)))!
    expect(recent).toHaveLength(2)
    expect(recent[0]!.action).toMatchObject({ type: 'open', payload: { id: other.entry.id } })
  })
})
