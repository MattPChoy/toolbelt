<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { PluginViewProps } from '@toolbelt/api'
import {
  JwtDecodeError,
  autoLabel,
  base64UrlDecode,
  decodeJwt,
  describeTimes,
  expiryStatus,
  extractTokens,
  formatUtc,
  keyKindFor,
  relativeTime,
  toEpochSeconds,
  verifySignature,
  type ExtractedToken,
  type VerifyResult,
} from '../core'
import {
  groupEntries,
  searchEntries,
  useHistory,
  type EntryPatch,
  type HistoryEntry,
} from '../history'
import HistorySidebar, { type StatusFilter } from './HistorySidebar.vue'
import Identicon from './Identicon.vue'
import JsonCard from './JsonCard.vue'
import TokenBox from './TokenBox.vue'

const props = defineProps<PluginViewProps>()
const host = props.host
const history = useHistory(host.storage)

const MOD =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'

// ---------- clock ----------
const now = ref(Date.now())
let tick: ReturnType<typeof setInterval> | undefined

// ---------- sidebar state ----------
const query = ref('')
const filter = ref<StatusFilter>('all')
const sidebar = ref<InstanceType<typeof HistorySidebar>>()

const visible = computed(() => {
  let list: HistoryEntry[] = searchEntries(history.entries.value, query.value.trim())
  if (filter.value !== 'all') {
    list = list.filter((e) => {
      const p = decodeSafe(e.token)?.payload
      if (!p) return false
      const expired = expiryStatus(p, now.value).state === 'expired'
      return filter.value === 'expired' ? expired : !expired
    })
  }
  return list
})
const groups = computed(() => groupEntries(visible.value, now.value))
const flat = computed(() => groups.value.flatMap((g) => g.entries))

function decodeSafe(token: string) {
  try {
    return decodeJwt(token)
  } catch {
    return null
  }
}

// ---------- editor state ----------
const text = ref('') // contents of the token box
const activeToken = ref('') // token currently decoded
const cleanup = ref<string | null>(null)
const rawBefore = ref<string | null>(null) // pre-cleanup text, memory only (Undo)
const candidates = ref<ExtractedToken[]>([])
const selectedId = ref<string | null>(null)
const tokenBox = ref<InstanceType<typeof TokenBox>>()

const selectedEntry = computed(
  () => history.entries.value.find((e) => e.id === selectedId.value) ?? null,
)

const parsed = computed(() => {
  if (!activeToken.value) return null
  try {
    return { ok: true as const, d: decodeJwt(activeToken.value) }
  } catch (e) {
    return {
      ok: false as const,
      error: e instanceof JwtDecodeError ? e : new JwtDecodeError((e as Error).message, 3),
    }
  }
})
const decoded = computed(() => (parsed.value?.ok ? parsed.value.d : null))
const errorInfo = computed(() => (parsed.value && !parsed.value.ok ? parsed.value.error : null))

/** Whatever decodes fine from an invalid token: the header, if its segment parses. */
const partialHeader = computed<Record<string, unknown> | null>(() => {
  const err = errorInfo.value
  if (!err || err.segment === 1) return null
  try {
    const v = JSON.parse(base64UrlDecode(activeToken.value.split('.')[0] ?? ''))
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null
  } catch {
    return null
  }
})

const status = computed(() =>
  decoded.value ? expiryStatus(decoded.value.payload, now.value) : null,
)
const times = computed(() => (decoded.value ? describeTimes(decoded.value.payload, now.value) : {}))
const label = computed(() =>
  decoded.value ? autoLabel(decoded.value.payload, activeToken.value) : null,
)
const keyKind = computed(() => (decoded.value ? keyKindFor(decoded.value.alg) : 'unsupported'))

const statusPill = computed(() => {
  const s = status.value
  if (!s) return null
  switch (s.state) {
    case 'valid':
      return { cls: 'p-g', text: `Valid · ${s.label}` }
    case 'expired':
      return { cls: 'p-r', text: s.label.replace(/^./, (c) => c.toUpperCase()) }
    case 'not-yet-valid':
      return { cls: 'p-a', text: 'Not valid yet' }
    default:
      return { cls: 'p-n', text: 'No expiry' }
  }
})
const sigNote = computed(() => {
  if (!decoded.value || decoded.value.alg === 'none') return null
  return verifyResult.value?.ok === true ? 'Signature verified' : 'Signature not checked'
})
const decodedAgo = computed(() =>
  selectedEntry.value ? relativeTime(selectedEntry.value.decodedAt / 1000, now.value) : null,
)

function utcTitle(raw: number) {
  const sec = toEpochSeconds(raw)
  return sec === undefined ? undefined : formatUtc(sec)
}

const claimRows = computed(() =>
  (['iat', 'nbf', 'exp'] as const).map((k) => {
    const t = times.value[k]
    const expired = k === 'exp' && t ? t.raw * 1000 <= now.value : false
    return { k, t, hl: expired, tone: k === 'exp' && t ? (expired ? 'r' : 'g') : '' }
  }),
)

// ---------- selecting / ingesting tokens ----------
function resetInput() {
  cleanup.value = null
  rawBefore.value = null
  candidates.value = []
}

async function selectEntry(id: string) {
  const e = history.entries.value.find((x) => x.id === id)
  if (!e) return
  await flushPending()
  resetInput()
  text.value = e.token
  activeToken.value = e.token
  selectedId.value = id
}

async function newToken() {
  await flushPending()
  resetInput()
  text.value = ''
  activeToken.value = ''
  selectedId.value = null
  await nextTick()
  actionsOpen.value = false
}

let commitTimer: ReturnType<typeof setTimeout> | undefined
async function commit(token: string, announce: boolean) {
  if (!decodeSafe(token)) return
  const { entry, existed } = await history.upsert(token)
  if (activeToken.value !== token) return
  await flushPending()
  selectedId.value = entry.id
  if (existed && announce) void host.ui.toast('Already in history — opened')
}

function applyToken(tok: ExtractedToken, raw: string, replace: boolean, chip: string | null) {
  activeToken.value = tok.token
  cleanup.value = chip
  if (replace) {
    text.value = tok.token
    rawBefore.value = raw.trim() === tok.token ? null : raw
  } else {
    rawBefore.value = null
  }
}

/** Run extraction on pasted (`replace`) or edited text and decode the first token found. */
function ingest(raw: string, replace: boolean) {
  clearTimeout(commitTimer)
  const r = extractTokens(raw)
  if (replace) text.value = raw
  if (r.tokens.length === 0) {
    resetInput()
    activeToken.value = raw.trim()
    void flushPending()
    selectedId.value = null
    return
  }
  candidates.value = r.tokens.length > 1 ? r.tokens : []
  const first = r.tokens[0]!
  applyToken(first, raw, replace, r.tokens.length > 1 ? first.cleanup : r.cleanup)
  if (replace) void commit(first.token, true)
  else commitTimer = setTimeout(() => void commit(first.token, true), 500)
}

function onBoxInput(v: string) {
  text.value = v
  ingest(v, false)
}
function onPasted(raw: string) {
  ingest(raw, true)
}

function pickCandidate(tok: ExtractedToken) {
  const raw = rawBefore.value ?? text.value
  applyToken(tok, raw, true, tok.cleanup)
  rawBefore.value = raw
  void commit(tok.token, true)
}

function undoCleanup() {
  const raw = rawBefore.value
  if (raw === null) return
  clearTimeout(commitTimer)
  text.value = raw
  activeToken.value = raw.trim()
  resetInput()
  void flushPending()
  selectedId.value = null
}

async function pasteFromClipboard() {
  try {
    const t = await host.clipboard.readText()
    if (t.trim()) ingest(t, true)
  } catch {
    void host.ui.toast("Couldn't read the clipboard — press " + MOD + '+V')
  }
}

function onWindowPaste(e: ClipboardEvent) {
  const t = e.target as HTMLElement | null
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return
  const raw = e.clipboardData?.getData('text')
  if (raw?.trim()) {
    e.preventDefault()
    ingest(raw, true)
  }
}

// ---------- title / notes (debounced autosave) ----------
const titleDraft = ref('')
const notesDraft = ref('')
const editingTitle = ref(false)
const saved = ref(false)
const titleEl = ref<HTMLInputElement>()
const notesEl = ref<HTMLTextAreaElement>()
const pending = new Map<string, EntryPatch>()
let saveTimer: ReturnType<typeof setTimeout> | undefined
let savedTimer: ReturnType<typeof setTimeout> | undefined

function queueSave(id: string, patch: EntryPatch) {
  pending.set(id, { ...pending.get(id), ...patch })
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => void flushPending(), 400)
}
async function flushPending() {
  clearTimeout(saveTimer)
  if (!pending.size) return
  const items = [...pending]
  pending.clear()
  for (const [id, patch] of items) await history.update(id, patch)
  saved.value = true
  clearTimeout(savedTimer)
  savedTimer = setTimeout(() => (saved.value = false), 1800)
}
function onTitleInput() {
  if (selectedId.value) queueSave(selectedId.value, { title: titleDraft.value.trim() })
}
function onNotesInput() {
  growNotes()
  if (selectedId.value) queueSave(selectedId.value, { notes: notesDraft.value })
}
function growNotes() {
  const el = notesEl.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = el.scrollHeight + 'px'
}
function onTitleBlur() {
  if (!titleDraft.value) editingTitle.value = false
}
async function editTitle() {
  if (!selectedEntry.value) return
  editingTitle.value = true
  await nextTick()
  titleEl.value?.focus()
}
async function editNotes() {
  if (!selectedEntry.value) return
  await nextTick()
  notesEl.value?.focus()
}

watch(selectedId, async () => {
  const e = selectedEntry.value
  titleDraft.value = e?.title ?? ''
  notesDraft.value = e?.notes ?? ''
  editingTitle.value = !!e?.title
  saved.value = false
  await nextTick()
  growNotes()
})

// ---------- signature verification (key lives only in component state) ----------
const keyText = ref('')
const verifyResult = ref<VerifyResult | null>(null)
const verifying = ref(false)

watch(activeToken, () => {
  keyText.value = ''
  verifyResult.value = null
})
watch(keyText, () => (verifyResult.value = null))

async function verify() {
  const tok = activeToken.value
  if (!decoded.value || verifying.value) return
  verifying.value = true
  try {
    const r = await verifySignature(tok, keyText.value)
    if (tok === activeToken.value) verifyResult.value = r
  } finally {
    verifying.value = false
  }
}
function onKeyEnter(e: KeyboardEvent) {
  if (keyKind.value === 'public-key' && !(e.metaKey || e.ctrlKey)) return // newline in PEM; ⌘↵ verifies
  e.preventDefault()
  void verify()
}

// ---------- actions ----------
async function copy(textToCopy: string, message: string) {
  try {
    await host.clipboard.writeText(textToCopy)
    void host.ui.toast(message)
  } catch {
    void host.ui.toast("Couldn't copy")
  }
}
const copyToken = () => activeToken.value && copy(activeToken.value, 'Copied token')
const copyPayload = () =>
  decoded.value && copy(JSON.stringify(decoded.value.payload, null, 2), 'Copied payload')
async function togglePin(id = selectedId.value) {
  if (!id) return
  const e = history.entries.value.find((x) => x.id === id)
  if (e) await history.update(id, { pinned: !e.pinned })
}
async function removeEntry(id = selectedId.value) {
  if (!id) return
  const idx = flat.value.findIndex((e) => e.id === id)
  const neighbour = flat.value[idx + 1] ?? flat.value[idx - 1]
  pending.delete(id)
  await history.remove(id)
  if (id === selectedId.value) {
    if (neighbour && neighbour.id !== id) await selectEntry(neighbour.id)
    else await newToken()
  }
}
async function clearAll() {
  pending.clear()
  const n = history.entries.value.length
  await history.clear()
  await newToken()
  void host.ui.toast(`Deleted ${n} ${n === 1 ? 'token' : 'tokens'}`)
}

// ---------- actions popover ----------
const actionsOpen = ref(false)
const actionIdx = ref(0)
const popEl = ref<HTMLElement>()
const actionsBtn = ref<HTMLElement>()

const actions = computed(() => {
  const hasEntry = !!selectedEntry.value
  return [
    { id: 'copy-token', label: 'Copy token', keys: [MOD, '⇧', 'C'], disabled: !activeToken.value },
    { id: 'copy-payload', label: 'Copy payload', keys: [] as string[], disabled: !decoded.value },
    {
      id: 'pin',
      label: selectedEntry.value?.pinned ? 'Unpin' : 'Pin',
      keys: [MOD, 'P'],
      disabled: !hasEntry,
    },
    { id: 'title', label: 'Edit title', keys: ['F2'], disabled: !hasEntry },
    { id: 'notes', label: 'Edit notes', keys: [MOD, 'E'], disabled: !hasEntry },
    { id: 'delete', label: 'Delete', keys: [] as string[], disabled: !hasEntry, danger: true },
  ]
})

function openActions() {
  actionIdx.value = Math.max(
    0,
    actions.value.findIndex((a) => !a.disabled),
  )
  actionsOpen.value = true
}
function toggleActions() {
  if (actionsOpen.value) actionsOpen.value = false
  else openActions()
}
function runAction(id: string) {
  const a = actions.value.find((x) => x.id === id)
  if (!a || a.disabled) return
  actionsOpen.value = false
  switch (id) {
    case 'copy-token':
      void copyToken()
      break
    case 'copy-payload':
      void copyPayload()
      break
    case 'pin':
      void togglePin()
      break
    case 'title':
      void editTitle()
      break
    case 'notes':
      void editNotes()
      break
    case 'delete':
      void removeEntry()
      break
  }
}
function moveAction(d: number) {
  const n = actions.value.length
  let i = actionIdx.value
  for (let k = 0; k < n; k++) {
    i = (i + d + n) % n
    if (!actions.value[i]!.disabled) break
  }
  actionIdx.value = i
}

// ---------- keyboard ----------
function stop(e: Event) {
  e.preventDefault()
  e.stopPropagation()
}
function moveSelection(d: number) {
  const list = flat.value
  if (!list.length) return
  const i = list.findIndex((e) => e.id === selectedId.value)
  const next =
    list[i < 0 ? (d > 0 ? 0 : list.length - 1) : Math.min(Math.max(i + d, 0), list.length - 1)]!
  void selectEntry(next.id)
  void nextTick(() =>
    document.querySelector('.side .row.sel')?.scrollIntoView({ block: 'nearest' }),
  )
}

// Captured on window so Esc/shortcuts are seen before the host frame's Esc handler.
function onKey(e: KeyboardEvent) {
  if (e.isComposing) return
  const mod = e.metaKey || e.ctrlKey
  const k = e.key.toLowerCase()
  const t = e.target as HTMLElement | null
  const inField = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)

  if (e.key === 'Escape') {
    if (actionsOpen.value) {
      actionsOpen.value = false
      stop(e)
      return
    }
    if (sidebar.value?.closeConfirm()) {
      stop(e)
      return
    }
    return // nothing of ours is open: let it bubble so the frame blurs a field or hides
  }
  if (mod && k === 'k') {
    stop(e)
    toggleActions()
    return
  }
  if (actionsOpen.value) {
    if (e.key === 'ArrowDown') {
      stop(e)
      moveAction(1)
    } else if (e.key === 'ArrowUp') {
      stop(e)
      moveAction(-1)
    } else if (e.key === 'Enter') {
      stop(e)
      runAction(actions.value[actionIdx.value]!.id)
    }
    return
  }
  if (mod && k === 'n') {
    stop(e)
    void newToken()
    return
  }
  if (mod && k === 'f') {
    stop(e)
    sidebar.value?.focusSearch()
    return
  }
  if (mod && e.shiftKey && k === 'c') {
    stop(e)
    void copyToken()
    return
  }
  if (mod && !e.shiftKey && k === 'p') {
    stop(e)
    void togglePin()
    return
  }
  if (mod && !e.shiftKey && k === 'e') {
    stop(e)
    void editNotes()
    return
  }
  if (e.key === 'F2') {
    stop(e)
    void editTitle()
    return
  }
  if (inField) return
  if (e.key === '/' && !mod) {
    stop(e)
    sidebar.value?.focusSearch()
    return
  }
  if (e.key === 'ArrowDown') {
    stop(e)
    moveSelection(1)
  } else if (e.key === 'ArrowUp') {
    stop(e)
    moveSelection(-1)
  }
}

function onPointerDown(e: PointerEvent) {
  if (!actionsOpen.value) return
  const t = e.target as Node
  if (popEl.value?.contains(t) || actionsBtn.value?.contains(t)) return
  actionsOpen.value = false
}

// ---------- lifecycle ----------
onMounted(async () => {
  tick = setInterval(() => (now.value = Date.now()), 30_000)
  window.addEventListener('keydown', onKey, true)
  window.addEventListener('paste', onWindowPaste)
  window.addEventListener('pointerdown', onPointerDown, true)
  await history.load()

  const p = props.payload as
    { id?: unknown; token?: unknown; cleanup?: unknown } | string | undefined
  const payload = typeof p === 'string' ? { token: p } : p
  if (
    payload &&
    typeof payload.id === 'string' &&
    history.entries.value.some((e) => e.id === payload.id)
  ) {
    await selectEntry(payload.id)
  } else if (payload && typeof payload.token === 'string' && payload.token) {
    const token = payload.token.trim()
    activeToken.value = token
    text.value = token
    cleanup.value = typeof payload.cleanup === 'string' ? payload.cleanup : null
    await commit(token, false)
  } else if (history.entries.value.length) {
    const latest = [...history.entries.value].sort((a, b) => b.openedAt - a.openedAt)[0]!
    await selectEntry(latest.id)
  }
})

onBeforeUnmount(() => {
  clearInterval(tick)
  clearTimeout(commitTimer)
  clearTimeout(savedTimer)
  window.removeEventListener('keydown', onKey, true)
  window.removeEventListener('paste', onWindowPaste)
  window.removeEventListener('pointerdown', onPointerDown, true)
  void flushPending()
  keyText.value = ''
})
</script>

<template>
  <div class="jv">
    <HistorySidebar
      ref="sidebar"
      v-model:query="query"
      v-model:filter="filter"
      :groups="groups"
      :total="history.entries.value.length"
      :selected-id="selectedId"
      :now="now"
      :mod="MOD"
      @select="selectEntry"
      @new="newToken"
      @pin="togglePin"
      @remove="removeEntry"
      @clear="clearAll"
    />

    <section class="main" aria-live="off">
      <!-- Empty / new -->
      <div v-if="!activeToken" class="empty">
        <span class="tile">JW</span>
        <h3>Paste a token to decode</h3>
        <div class="kg">
          <kbd>{{ MOD }}</kbd><kbd>V</kbd>
        </div>
        <div class="sub">Paste a token, header, or curl command</div>
        <button class="btn sm" type="button" @click="pasteFromClipboard">
          Paste from clipboard
        </button>
        <div class="sub dim">Tokens are saved locally to history.</div>
      </div>

      <template v-else>
        <!-- Title + notes -->
        <div v-if="selectedEntry" class="th">
          <div class="tr">
            <Identicon :token="selectedEntry.token" :size="20" />
            <input
              v-if="editingTitle"
              ref="titleEl"
              v-model="titleDraft"
              class="ti"
              type="text"
              aria-label="Title"
              :placeholder="label?.text"
              spellcheck="false"
              @input="onTitleInput"
              @blur="onTitleBlur"
              @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
            />
            <template v-else>
              <span class="ti idl" :class="{ mono: label?.mono }">{{ label?.text }}</span>
              <button class="btn gh sm idn" type="button" @click="editTitle">
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.5"
                >
                  <path d="M2 14l3-.5 8-8-2.5-2.5-8 8z" />
                </svg>
                Add title
              </button>
            </template>
            <span class="flex" />
            <span class="sv" :class="{ on: saved }" aria-live="polite">
              <svg
                width="11"
                height="11"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
              >
                <path d="M3 8.5l3.2 3.2L13 4.8" />
              </svg>
              Saved
            </span>
          </div>
          <textarea
            ref="notesEl"
            v-model="notesDraft"
            class="tn"
            rows="1"
            placeholder="Add notes…"
            aria-label="Notes"
            @input="onNotesInput"
          />
        </div>
        <div v-else-if="errorInfo" class="th slim"><div class="thr">Untitled token</div></div>
        <div v-else class="th slim">
          <div class="tr">
            <Identicon :token="activeToken" :size="20" />
            <span class="ti idl" :class="{ mono: label?.mono }">{{ label?.text }}</span>
          </div>
        </div>

        <!-- Status line -->
        <div class="status">
          <span v-if="errorInfo" class="pill p-r">Can't decode</span>
          <template v-else-if="statusPill">
            <span class="pill" :class="statusPill.cls">{{ statusPill.text }}</span>
            <span v-if="sigNote || decodedAgo" class="sq">
              <span v-if="sigNote" :class="{ ok: verifyResult?.ok === true }">{{ sigNote }}</span>
              <span v-if="decodedAgo">
                <span v-if="sigNote" aria-hidden="true"> · </span>Decoded {{ decodedAgo }}
              </span>
            </span>
          </template>
          <span class="flex" />
          <span v-if="decoded" class="sact">
            <button class="btn sm" type="button" @click="copyToken">
              <svg
                width="13"
                height="13"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                stroke-width="1.5"
              >
                <rect x="5" y="5" width="8" height="8" rx="1.5" />
                <path d="M3 10.5V4a1 1 0 011-1h6.5" />
              </svg>
              Copy token
            </button>
            <button
              ref="actionsBtn"
              class="btn sm"
              type="button"
              aria-haspopup="menu"
              :aria-expanded="actionsOpen"
              @click="toggleActions"
            >
              Actions
              <span class="kg"
                ><kbd>{{ MOD }}</kbd
                ><kbd>K</kbd></span
              >
            </button>
          </span>
        </div>

        <!-- Encoded token -->
        <div class="lrow">
          <span class="lbl">Encoded token</span>
          <span v-if="cleanup && candidates.length < 2" class="hint">{{ cleanup }}</span>
          <button
            v-if="rawBefore !== null"
            class="btn gh sm undo"
            type="button"
            @click="undoCleanup"
          >
            Undo
          </button>
          <span class="flex" />
          <span class="muted"
            >Paste to replace
            <span class="kg"
              ><kbd>{{ MOD }}</kbd
              ><kbd>V</kbd></span
            ></span
          >
        </div>
        <div v-if="candidates.length > 1" class="pick" role="group" aria-label="Decode which?">
          <span class="muted">Found {{ candidates.length }} tokens. Decode which?</span>
          <button
            v-for="(c, i) in candidates"
            :key="c.token"
            type="button"
            class="chip"
            :class="{ on: c.token === activeToken }"
            @click="pickCandidate(c)"
          >
            {{ c.name ?? `Token ${i + 1}` }}
          </button>
        </div>
        <TokenBox
          ref="tokenBox"
          :model-value="text"
          :invalid="!!errorInfo"
          :bad-segment="errorInfo?.segment ?? null"
          @update:model-value="onBoxInput"
          @pasted="onPasted"
        />
        <div v-if="errorInfo" class="err" role="alert">
          <span class="dot r" />{{ errorInfo.message }}
        </div>
        <div v-if="errorInfo && partialHeader" class="muted">
          Header decoded fine; payload and signature are held until the token parses.
        </div>

        <!-- Header / payload -->
        <div v-if="decoded" class="cols">
          <JsonCard
            title="Header"
            swatch="var(--seg-header)"
            :value="decoded.header"
            copy-label="Copy header"
            @copy="copy($event, 'Copied header')"
          />
          <JsonCard
            title="Payload"
            swatch="var(--seg-payload)"
            :value="decoded.payload"
            date-pills
            copy-label="Copy payload"
            @copy="copy($event, 'Copied payload')"
          />
        </div>
        <JsonCard
          v-else-if="partialHeader"
          title="Header"
          swatch="var(--seg-header)"
          :value="partialHeader"
          copy-label="Copy header"
          @copy="copy($event, 'Copied header')"
        />

        <!-- Claims -->
        <div v-if="decoded" class="card tcard">
          <table class="tbl">
            <thead>
              <tr>
                <th>Claim</th>
                <th>Raw</th>
                <th>Local time</th>
                <th>Relative</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in claimRows" :key="r.k" :class="{ hl: r.hl }">
                <td>{{ r.k }}</td>
                <td class="mono tnum" :class="{ none: !r.t }">{{ r.t ? r.t.raw : '-' }}</td>
                <td
                  class="tnum"
                  :class="{ none: !r.t }"
                  :title="r.t ? utcTitle(r.t.raw) : undefined"
                >
                  {{ r.t ? r.t.human : 'not set' }}
                </td>
                <td class="tnum" :class="[r.tone, { none: !r.t }]">
                  {{ r.t ? r.t.relative : '-' }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- Signature -->
        <div v-if="decoded" class="card sigc">
          <div class="ch">
            <span class="lbl"
              ><span class="sw" style="background: var(--seg-signature)" />Signature</span
            >
            <span class="pill p-n nd mono">{{ decoded.alg || 'no alg' }} detected</span>
          </div>
          <div v-if="keyKind === 'none'" class="sigb">
            <span class="pill p-a nd">Unsigned token</span>
            <span class="muted">alg is “none” — there is no signature to verify.</span>
          </div>
          <div v-else-if="keyKind === 'unsupported'" class="sigb">
            <span class="pill p-a nd">Unsupported</span>
            <span class="muted">Can’t verify algorithm {{ decoded.alg || '(missing)' }}.</span>
          </div>
          <template v-else>
            <div class="sigb" :class="{ col: keyKind === 'public-key' }">
              <label class="input mono keyin" :class="{ ta: keyKind === 'public-key' }">
                <span class="kl">{{ keyKind === 'secret' ? 'secret' : 'public key (PEM)' }}</span>
                <input
                  v-if="keyKind === 'secret'"
                  v-model="keyText"
                  type="text"
                  class="kf"
                  aria-label="Shared secret"
                  spellcheck="false"
                  autocomplete="off"
                  autocapitalize="off"
                  @keydown.enter="onKeyEnter"
                />
                <textarea
                  v-else
                  v-model="keyText"
                  class="kf"
                  rows="4"
                  aria-label="Public key (PEM)"
                  spellcheck="false"
                  placeholder="-----BEGIN PUBLIC KEY-----"
                  @keydown.enter="onKeyEnter"
                />
              </label>
              <div class="vr">
                <button class="btn pri" type="button" :disabled="verifying" @click="verify">
                  Verify
                  <span class="kg"
                    ><kbd>{{ keyKind === 'public-key' ? MOD + '↵' : '↵' }}</kbd></span
                  >
                </button>
                <span v-if="verifyResult?.ok" class="pill p-g">Signature verified</span>
                <span v-else-if="verifyResult" class="pill p-r vres">{{
                  verifyResult.reason
                }}</span>
              </div>
            </div>
            <div class="note">
              The {{ keyKind === 'secret' ? 'secret' : 'key' }} stays in this window and is never
              saved.
            </div>
          </template>
        </div>
      </template>
    </section>

    <!-- Actions popover -->
    <Transition name="pop">
      <div v-if="actionsOpen" ref="popEl" class="pop glass-menu" role="menu" aria-label="Actions">
        <div class="ps">
          <svg
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
          >
            <circle cx="7" cy="7" r="4.5" />
            <path d="M10.5 10.5L14 14" />
          </svg>
          <span class="pst">Actions for {{ selectedEntry?.title || label?.text || 'token' }}</span>
        </div>
        <button
          v-for="(a, i) in actions"
          :key="a.id"
          type="button"
          role="menuitem"
          class="pi"
          :class="{ sel: i === actionIdx, d: a.danger, off: a.disabled }"
          :disabled="a.disabled"
          @mousemove="actionIdx = i"
          @click="runAction(a.id)"
        >
          {{ a.label }}
          <span v-if="a.keys.length" class="kg"
            ><kbd v-for="k in a.keys" :key="k">{{ k }}</kbd></span
          >
        </button>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.jv {
  position: absolute;
  inset: 0;
  display: flex;
  min-height: 0;
}
.main {
  flex: 1;
  min-width: 0;
  padding: var(--space-2);
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  overflow-y: auto;
  scrollbar-width: thin;
}
.main > * {
  flex-shrink: 0;
}
.flex {
  flex: 1;
}
.muted {
  color: var(--text-2);
  font-size: var(--font-sm);
}
.lbl {
  font-size: var(--font-xs);
  letter-spacing: 0.02em;
  text-transform: uppercase;
  color: var(--text-3);
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
}
.empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-1);
  text-align: center;
  padding: var(--space-3);
  border: 1px dashed var(--border-strong);
  border-radius: var(--radius-md);
  color: var(--text-2);
}
.empty h3 {
  margin: 0;
  font-size: var(--font-lg);
  font-weight: 500;
  color: var(--text-1);
}
.empty .sub {
  font-size: var(--font-sm);
}
.empty .dim {
  color: var(--text-3);
}

/* header */
.th {
  display: flex;
  flex-direction: column;
  gap: var(--space-0_5);
  padding-bottom: var(--space-2);
  border-bottom: 1px solid var(--border);
}
.th.slim {
  padding-bottom: var(--space-1);
}
.thr {
  font-size: var(--font-lg);
  font-weight: 500;
  line-height: 1.3;
  color: var(--text-3);
}
.tr {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  min-height: 32px;
}
.ti {
  flex: 1;
  min-width: 0;
  background: transparent;
  border: 0;
  outline: 0;
  color: var(--text-1);
  font-family: inherit;
  font-size: var(--font-2xl);
  font-weight: 500;
  line-height: 1.4;
  padding: var(--space-0_5) 0;
  letter-spacing: -0.01em;
}
.ti::placeholder,
.tn::placeholder {
  color: var(--text-3);
}
.ti.idl {
  flex: none;
  max-width: 70%;
  color: var(--text-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: var(--font-2xl);
}
.ti.idl.mono {
  font-size: var(--font-xl);
}
.idn {
  color: var(--text-3);
  padding: 0 var(--space-1);
  gap: var(--space-0_5);
  font-weight: 400;
}
.tn {
  display: block;
  width: 100%;
  background: transparent;
  border: 0;
  outline: 0;
  resize: none;
  overflow: hidden;
  color: var(--text-2);
  font-family: inherit;
  font-size: var(--font-md);
  line-height: 1.5;
  padding: var(--space-0_5) 0;
  min-height: 24px;
}
.sv {
  display: inline-flex;
  align-items: center;
  gap: var(--space-0_5);
  color: var(--text-3);
  font-size: var(--font-xs);
  opacity: 0;
  transition: opacity 200ms;
  flex: none;
}
.sv.on {
  opacity: 1;
}

.status {
  display: flex;
  gap: var(--space-1);
  align-items: center;
  min-height: 32px;
}
/* One line tall and wrapping: the "Decoded" part drops whole when space is tight;
   the first part only ellipsises once it is alone and still too wide. */
.sq {
  display: flex;
  flex: 0 1 auto;
  flex-wrap: wrap;
  column-gap: var(--space-0_5);
  min-width: 0;
  max-height: var(--space-2);
  overflow: hidden;
  color: var(--text-2);
  font-size: var(--font-sm);
  line-height: var(--space-2);
}
.sq > span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sq .ok {
  color: var(--tone-ok);
}
.sact {
  display: inline-flex;
  flex: none;
  gap: var(--space-1);
}
.pill.nd::before {
  display: none;
}

.lrow {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  margin-bottom: calc(var(--space-0_5) * -1);
  min-height: 24px;
}
.hint {
  display: inline-flex;
  align-items: center;
  height: 24px;
  padding: 0 var(--space-1);
  border-radius: var(--radius-sm);
  background: var(--accent-a12);
  border: 1px solid var(--accent-a32);
  color: var(--text-accent);
  font-size: var(--font-xs);
  font-weight: 500;
}
.undo {
  color: var(--text-accent);
}
.pick {
  display: flex;
  align-items: center;
  gap: var(--space-0_5);
  flex-wrap: wrap;
}
.chip {
  height: 24px;
  padding: 0 var(--space-1);
  border-radius: var(--radius-pill);
  background: var(--glass-fill-hover);
  border: 1px solid var(--border-strong);
  color: var(--text-2);
  font: 500 var(--font-xs)/1 var(--mono);
  cursor: pointer;
  transition:
    background var(--ease),
    color var(--ease),
    border-color var(--ease);
}
.chip:hover {
  background: var(--white-a08);
  color: var(--text-1);
}
.chip.on {
  background: var(--accent-a16);
  border-color: var(--accent-a50);
  color: var(--text-accent);
}
.err {
  display: flex;
  gap: var(--space-1);
  align-items: center;
  color: var(--tone-danger);
  font-size: var(--font-sm);
}

.cols {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-1);
  align-items: start;
}
.cols > * {
  min-width: 0;
}
@media (max-width: 760px) {
  .cols {
    grid-template-columns: 1fr;
  }
}

.tcard {
  border-radius: var(--radius-md);
  overflow: hidden;
}
.tbl {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--font-sm);
}
.tbl th {
  font-weight: 500;
  text-align: left;
  color: var(--text-3);
  font-size: var(--font-xs);
  letter-spacing: 0.02em;
  text-transform: uppercase;
  padding: 0 var(--space-2);
  height: 32px;
  border-bottom: 1px solid var(--border);
}
.tbl td {
  padding: 0 var(--space-2);
  height: 32px;
  border-bottom: 1px solid var(--border);
  color: var(--text-2);
  transition: background var(--ease);
}
.tbl tr:last-child td {
  border-bottom: 0;
}
.tbl td:first-child {
  color: var(--text-1);
  font-family: var(--mono);
}
.tbl tr.hl td {
  background: var(--danger-a07);
}
.tbl tbody tr:hover td {
  background: var(--glass-fill-hover);
}
.tbl tr.hl:hover td {
  background: var(--danger-a11);
}
.tbl .none {
  color: var(--text-3);
}
.tbl .r {
  color: var(--tone-danger);
}
.tbl .g {
  color: var(--tone-ok);
}

.sigc {
  border-radius: var(--radius-md);
  overflow: hidden;
}
.ch {
  height: 32px;
  padding: 0 var(--space-2);
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-bottom: 1px solid var(--border);
}
.sw {
  width: 8px;
  height: 8px;
  border-radius: var(--radius-sm);
}
.sigb {
  padding: var(--space-2) var(--space-2) var(--space-1);
  display: flex;
  gap: var(--space-1);
  align-items: center;
}
.sigb.col {
  flex-direction: column;
  align-items: stretch;
}
.keyin {
  flex: 1;
  min-width: 0;
  font-size: var(--font-sm);
  gap: var(--space-1);
  display: flex;
  align-items: center;
  padding: 0 var(--space-1);
  height: 32px;
  cursor: text;
}
.keyin:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-a28);
}
.keyin.ta {
  height: auto;
  align-items: flex-start;
  padding: var(--space-1) var(--space-1);
  flex-direction: column;
  gap: var(--space-0_5);
}
.kl {
  color: var(--text-3);
  flex: none;
}
.kf {
  flex: 1;
  min-width: 0;
  width: 100%;
  background: transparent;
  border: 0;
  outline: 0;
  color: var(--text-1);
  font: inherit;
  padding: 0;
  resize: vertical;
}
.vr {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  flex: none;
  min-height: 32px;
}
.vres {
  white-space: normal;
  height: auto;
  min-height: 24px;
  padding: var(--space-0_5) var(--space-1);
}
.btn:disabled {
  opacity: 0.6;
  cursor: default;
}
.note {
  padding: 0 var(--space-2) var(--space-2);
  color: var(--text-3);
  font-size: var(--font-sm);
}

/* actions popover */
.pop {
  position: absolute;
  right: 16px;
  top: 8px;
  width: 256px;
  border-radius: var(--radius-lg);
  padding: var(--space-0_5);
  z-index: 5;
}
.ps {
  height: 32px;
  display: flex;
  align-items: center;
  padding: 0 var(--space-1);
  color: var(--text-3);
  border-bottom: 1px solid var(--border);
  margin-bottom: var(--space-0_5);
  gap: var(--space-1);
}
.pst {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}
.pi {
  width: 100%;
  height: 32px;
  border-radius: var(--radius-sm);
  padding: 0 var(--space-1);
  display: flex;
  align-items: center;
  gap: var(--space-1);
  border: 0;
  background: transparent;
  color: var(--text-1);
  font-size: var(--font-sm);
  text-align: left;
  cursor: pointer;
  transition: background var(--ease);
}
.pi.sel {
  background: var(--white-a08);
}
.pi.d {
  color: var(--tone-danger);
}
.pi.off {
  color: var(--text-3);
  cursor: default;
}
.pi .kg {
  margin-left: auto;
}
.pop-enter-active,
.pop-leave-active {
  transition:
    opacity 120ms,
    transform 120ms;
}
.pop-enter-from,
.pop-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}
</style>
