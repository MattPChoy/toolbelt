/**
 * History store on top of `host.storage` (key `history`), plus settings (key `settings`).
 * Pure helpers are exported separately so they can be unit-tested without Vue or storage.
 */
import { ref } from 'vue'
import type { PluginStorage } from '@toolbelt/api'
import { autoLabel, decodeJwt, tokenId, type AutoLabel, type DecodedJwt } from './core'

export interface HistoryEntry {
  id: string
  token: string
  title?: string
  notes?: string
  pinned: boolean
  decodedAt: number
  openedAt: number
}

export interface Settings {
  saveHistory: boolean
  retentionDays: number
}

export const DEFAULT_SETTINGS: Settings = { saveHistory: true, retentionDays: 30 }
export const HISTORY_KEY = 'history'
export const SETTINGS_KEY = 'settings'
const DAY = 86_400_000

// ---------- decoded-entry info (cached; token is immutable per id) ----------

export interface EntryInfo {
  decoded: DecodedJwt
  label: AutoLabel
}
const infoCache = new Map<string, EntryInfo | null>()

export function entryInfo(entry: Pick<HistoryEntry, 'id' | 'token'>): EntryInfo | null {
  if (infoCache.has(entry.id)) return infoCache.get(entry.id)!
  let info: EntryInfo | null
  try {
    const decoded = decodeJwt(entry.token)
    info = { decoded, label: autoLabel(decoded.payload, entry.token) }
  } catch {
    info = null
  }
  infoCache.set(entry.id, info)
  return info
}

// ---------- pure logic ----------

export function sanitizeEntries(raw: unknown): HistoryEntry[] {
  if (!Array.isArray(raw)) return []
  const out: HistoryEntry[] = []
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue
    const e = r as Partial<HistoryEntry>
    if (typeof e.token !== 'string' || !e.token) continue
    const decodedAt = typeof e.decodedAt === 'number' ? e.decodedAt : Date.now()
    const entry: HistoryEntry = {
      id: typeof e.id === 'string' && e.id ? e.id : tokenId(e.token),
      token: e.token,
      pinned: e.pinned === true,
      decodedAt,
      openedAt: typeof e.openedAt === 'number' ? e.openedAt : decodedAt,
    }
    if (typeof e.title === 'string' && e.title) entry.title = e.title
    if (typeof e.notes === 'string' && e.notes) entry.notes = e.notes
    out.push(entry)
  }
  return out
}

/** Drop unpinned entries not opened within `retentionDays`. */
export function pruneEntries(
  entries: HistoryEntry[],
  retentionDays: number,
  now: number,
): HistoryEntry[] {
  const cutoff = now - retentionDays * DAY
  return entries.filter((e) => e.pinned || e.openedAt >= cutoff)
}

export function upsertEntry(
  entries: HistoryEntry[],
  token: string,
  now: number,
): { entries: HistoryEntry[]; entry: HistoryEntry; existed: boolean } {
  const t = token.trim()
  const id = tokenId(t)
  const found = entries.find((e) => e.id === id)
  if (found) {
    const entry = { ...found, openedAt: now }
    return { entries: entries.map((e) => (e.id === id ? entry : e)), entry, existed: true }
  }
  const entry: HistoryEntry = { id, token: t, pinned: false, decodedAt: now, openedAt: now }
  return { entries: [entry, ...entries], entry, existed: false }
}

export interface EntryPatch {
  title?: string
  notes?: string
  pinned?: boolean
}

export function updateEntry(
  entries: HistoryEntry[],
  id: string,
  patch: EntryPatch,
): HistoryEntry[] {
  return entries.map((e) => {
    if (e.id !== id) return e
    const next = { ...e }
    if (patch.title !== undefined) {
      if (patch.title) next.title = patch.title
      else delete next.title
    }
    if (patch.notes !== undefined) {
      if (patch.notes) next.notes = patch.notes
      else delete next.notes
    }
    if (patch.pinned !== undefined) next.pinned = patch.pinned
    return next
  })
}

function collectStrings(v: unknown, out: string[], depth = 0): void {
  if (depth > 6) return
  if (typeof v === 'string') out.push(v)
  else if (Array.isArray(v)) for (const x of v) collectStrings(x, out, depth + 1)
  else if (v && typeof v === 'object')
    for (const x of Object.values(v)) collectStrings(x, out, depth + 1)
}

/** Search title, notes, auto-label and the payload's JSON string values. Every term must match. */
export function searchEntries(entries: HistoryEntry[], query: string): HistoryEntry[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!terms.length) return entries
  return entries.filter((e) => {
    const info = entryInfo(e)
    const parts: string[] = [e.title ?? '', e.notes ?? '', info?.label.text ?? '']
    if (info) collectStrings(info.decoded.payload, parts)
    const hay = parts.join('\n').toLowerCase()
    return terms.every((t) => hay.includes(t))
  })
}

export type GroupName = 'Pinned' | 'Today' | 'Yesterday' | 'Earlier'
export interface HistoryGroup {
  name: GroupName
  entries: HistoryEntry[]
}

/** Pinned first, then Today / Yesterday / Earlier (by local day of `openedAt`), newest first. Empty groups omitted. */
export function groupEntries(entries: HistoryEntry[], now: number): HistoryGroup[] {
  const startToday = new Date(now).setHours(0, 0, 0, 0)
  const startYesterday = new Date(startToday - 12 * 3600_000).setHours(0, 0, 0, 0)
  const buckets: Record<GroupName, HistoryEntry[]> = {
    Pinned: [],
    Today: [],
    Yesterday: [],
    Earlier: [],
  }
  for (const e of [...entries].sort((a, b) => b.openedAt - a.openedAt)) {
    if (e.pinned) buckets.Pinned.push(e)
    else if (e.openedAt >= startToday) buckets.Today.push(e)
    else if (e.openedAt >= startYesterday) buckets.Yesterday.push(e)
    else buckets.Earlier.push(e)
  }
  return (['Pinned', 'Today', 'Yesterday', 'Earlier'] as const)
    .filter((name) => buckets[name].length)
    .map((name) => ({ name, entries: buckets[name] }))
}

/** Pinned first, then most recently opened. */
export function sortForRecent(entries: HistoryEntry[]): HistoryEntry[] {
  return [...entries].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.openedAt - a.openedAt)
}

// ---------- storage ----------

export function sanitizeSettings(raw: unknown): Settings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Settings>
  return {
    saveHistory: typeof r.saveHistory === 'boolean' ? r.saveHistory : DEFAULT_SETTINGS.saveHistory,
    retentionDays:
      typeof r.retentionDays === 'number' && r.retentionDays > 0
        ? r.retentionDays
        : DEFAULT_SETTINGS.retentionDays,
  }
}

/** Read (and prune in memory) history + settings without writing. Dev-only `?seed` fills an empty store. */
export async function readHistory(
  storage: PluginStorage,
  now = Date.now(),
): Promise<{ entries: HistoryEntry[]; settings: Settings; pruned: boolean }> {
  const settings = sanitizeSettings(await storage.get(SETTINGS_KEY))
  let raw = await storage.get(HISTORY_KEY)
  if (
    import.meta.env.DEV &&
    typeof location !== 'undefined' &&
    new URLSearchParams(location.search).has('seed')
  ) {
    const empty = !Array.isArray(raw) || raw.length === 0
    if (empty) {
      const { seedEntries } = await import('./view/seed')
      raw = seedEntries(now)
      await storage.set(HISTORY_KEY, raw)
    }
  }
  const all = sanitizeEntries(raw)
  const kept = pruneEntries(all, settings.retentionDays, now)
  return { entries: kept, settings, pruned: kept.length !== all.length }
}

/** Reactive history store. `useHistory(host.storage)` in a view; pure logic lives above. */
export function createHistoryStore(storage: PluginStorage, clock: () => number = Date.now) {
  const entries = ref<HistoryEntry[]>([])
  const settings = ref<Settings>({ ...DEFAULT_SETTINGS })
  let chain: Promise<unknown> = Promise.resolve()

  function persist(): Promise<unknown> {
    if (!settings.value.saveHistory) return chain
    const snapshot = entries.value.map((e) => ({ ...e }))
    chain = chain.then(() => storage.set(HISTORY_KEY, snapshot)).catch(() => undefined)
    return chain
  }

  async function load() {
    const r = await readHistory(storage, clock())
    settings.value = r.settings
    entries.value = r.entries
    if (r.pruned) await persist()
  }

  async function prune(): Promise<number> {
    const before = entries.value.length
    entries.value = pruneEntries(entries.value, settings.value.retentionDays, clock())
    const removed = before - entries.value.length
    if (removed) await persist()
    return removed
  }

  async function upsert(token: string) {
    const r = upsertEntry(entries.value, token, clock())
    entries.value = r.entries
    await persist()
    return { entry: r.entry, existed: r.existed }
  }

  async function update(id: string, patch: EntryPatch) {
    entries.value = updateEntry(entries.value, id, patch)
    await persist()
  }

  async function remove(id: string) {
    entries.value = entries.value.filter((e) => e.id !== id)
    await persist()
  }

  async function clear() {
    entries.value = []
    await persist()
  }

  async function setSettings(patch: Partial<Settings>) {
    settings.value = sanitizeSettings({ ...settings.value, ...patch })
    const snap = { ...settings.value }
    chain = chain.then(() => storage.set(SETTINGS_KEY, snap)).catch(() => undefined)
    await chain
  }

  return { entries, settings, load, prune, upsert, update, remove, clear, setSettings }
}

export type HistoryStore = ReturnType<typeof createHistoryStore>
export const useHistory = createHistoryStore
