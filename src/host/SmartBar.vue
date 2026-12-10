<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { HostApi, InputSource, ToolbeltPlugin } from '@toolbelt/api'
import { detectAll, recentAll, type RankedMatch } from './registry'
import { readClipboardText, writeClipboardText } from './hostApi'
import { observeBar } from './window'

const props = defineProps<{ hostFor: (p: ToolbeltPlugin) => HostApi }>()
const emit = defineEmits<{
  (e: 'open', plugin: ToolbeltPlugin, payload: unknown): void
  (e: 'hide'): void
  (e: 'copied'): void
}>()

interface Row extends RankedMatch {
  key: string
  group?: string
  compact?: boolean
}

const root = ref<HTMLElement>()
const inputEl = ref<HTMLInputElement>()
const query = ref('')
const results = ref<RankedMatch[]>([])
const settled = ref(true) // detection finished for current query
const clipboardRow = ref<RankedMatch | null>(null)
const recentRows = ref<RankedMatch[]>([])
const selected = ref(0)

let seq = 0
let timer: ReturnType<typeof setTimeout> | undefined
let nextSource: InputSource = 'typed'
let stopObserve: (() => void) | undefined

const rows = computed<Row[]>(() => {
  if (query.value.trim()) return results.value.map((r, i) => ({ ...r, key: `r${i}` }))
  const out: Row[] = []
  if (clipboardRow.value) out.push({ ...clipboardRow.value, key: 'clip', group: 'From clipboard' })
  recentRows.value
    .slice(0, clipboardRow.value ? 4 : 5)
    .forEach((r, i) =>
      out.push({ ...r, key: `rec${i}`, group: i === 0 ? 'Recent' : undefined, compact: true }),
    )
  return out
})

const badge = computed(() => (query.value.trim() ? results.value[0]?.match.badge : undefined))
const showEmpty = computed(
  () => query.value.trim() !== '' && settled.value && results.value.length === 0,
)
const open = computed(() => rows.value.length > 0 || showEmpty.value)
const activeId = computed(() =>
  rows.value[selected.value] ? `sb-opt-${rows.value[selected.value]!.key}` : undefined,
)

function tile(r: Row) {
  return r.plugin.manifest.icon ?? r.plugin.manifest.name.slice(0, 2).toUpperCase()
}

/** Minimum score for a pasted match to open its tool without Enter. */
const AUTO_OPEN_MIN_SCORE = 0.6

/** Resolves with the fresh results, or null when the run was superseded. */
async function runDetect(text: string, source: InputSource): Promise<RankedMatch[] | null> {
  const my = ++seq
  if (!text.trim()) {
    results.value = []
    settled.value = true
    return []
  }
  settled.value = false
  const res = await detectAll(text, { source }, props.hostFor)
  if (my !== seq) return null
  results.value = res
  settled.value = true
  selected.value = 0
  return res
}

// Only a real paste may open a tool by itself, and only when the answer is
// unambiguous: exactly one match, and it opens a tool. A copy action would
// write the clipboard and hide the window unasked, so it never auto-runs.
function autoOpen(res: RankedMatch[] | null) {
  const only = res?.length === 1 ? res[0] : undefined
  if (!only || only.match.action.type !== 'open' || only.match.score < AUTO_OPEN_MIN_SCORE) return
  void activate({ ...only, key: 'r0' })
}

function onInput() {
  clearTimeout(timer)
  const source = nextSource
  nextSource = 'typed'
  selected.value = 0
  if (source === 'paste') void runDetect(query.value, 'paste').then(autoOpen)
  else timer = setTimeout(() => void runDetect(query.value, 'typed'), 60)
  if (!query.value.trim()) void runDetect('', 'typed')
}

function onPaste() {
  nextSource = 'paste'
  // A paste that inserts nothing (an image, say) fires no input event, so
  // drop the flag before a later keystroke can be mistaken for a paste.
  setTimeout(() => (nextSource = 'typed'))
}

async function refreshSuggestions() {
  const my = ++clipSeq
  let text: string
  try {
    text = (await readClipboardText()).trim()
  } catch {
    text = ''
  }
  const [clip, recent] = await Promise.all([
    text && text.length < 100_000
      ? detectAll(text, { source: 'clipboard' }, props.hostFor).then((r) => r[0] ?? null)
      : Promise.resolve(null),
    recentAll(props.hostFor, 5),
  ])
  if (my !== clipSeq) return
  clipboardRow.value = clip
  recentRows.value = recent
  selected.value = 0
}
let clipSeq = 0

async function activate(row: Row | undefined) {
  if (!row) return
  const a = row.match.action
  if (a.type === 'copy') {
    try {
      await writeClipboardText(a.value)
      emit('copied')
    } catch (e) {
      console.warn('[toolbelt] copy failed', e)
    }
    emit('hide')
  } else {
    emit('open', row.plugin, a.payload)
  }
}

function move(delta: number) {
  const n = rows.value.length
  if (!n) return
  selected.value = (selected.value + delta + n) % n
}

function onKey(e: KeyboardEvent) {
  if (e.isComposing) return
  switch (e.key) {
    case 'ArrowDown':
      e.preventDefault()
      move(1)
      break
    case 'ArrowUp':
      e.preventDefault()
      move(-1)
      break
    case 'Tab':
      e.preventDefault()
      move(e.shiftKey ? -1 : 1)
      break
    case 'Enter':
      e.preventDefault()
      void activate(rows.value[selected.value])
      break
    case 'Escape':
      e.preventDefault()
      emit('hide')
      break
    default:
      if ((e.metaKey || e.ctrlKey) && /^[1-9]$/.test(e.key)) {
        e.preventDefault()
        void activate(rows.value[Number(e.key) - 1])
      }
  }
}

function reset() {
  clearTimeout(timer)
  seq++
  query.value = ''
  results.value = []
  settled.value = true
  selected.value = 0
}

function focus() {
  void nextTick(() => inputEl.value?.focus())
}

watch(selected, () =>
  nextTick(() =>
    document.getElementById(activeId.value ?? '')?.scrollIntoView({ block: 'nearest' }),
  ),
)

onMounted(() => {
  if (root.value) stopObserve = observeBar(root.value)
  focus()
  if (import.meta.env.DEV) {
    const q = new URLSearchParams(location.search).get('q')
    if (q) {
      query.value = q
      void runDetect(q, 'paste').then(() => {
        // Dev-only: `?open` auto-runs the top match (used for screenshots).
        if (new URLSearchParams(location.search).has('open')) void activate(rows.value[0])
      })
      return
    }
  }
  void refreshSuggestions()
})
onBeforeUnmount(() => stopObserve?.())

defineExpose({ reset, focus, refreshSuggestions })
</script>

<template>
  <div ref="root" class="sb glass">
    <div class="sbi" data-tauri-drag-region>
      <svg
        data-tauri-drag-region
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        stroke-width="1.7"
        stroke-linecap="round"
        aria-hidden="true"
      >
        <circle cx="8.5" cy="8.5" r="5.5" />
        <path d="M13 13l4 4" />
      </svg>
      <input
        ref="inputEl"
        v-model="query"
        class="sbin"
        :class="{ typed: query }"
        type="text"
        role="combobox"
        aria-label="Search tools"
        aria-controls="sb-list"
        aria-autocomplete="list"
        :aria-expanded="open"
        :aria-activedescendant="activeId"
        placeholder="Paste a JWT to decode…"
        autofocus
        spellcheck="false"
        autocomplete="off"
        autocapitalize="off"
        @input="onInput"
        @paste="onPaste"
        @keydown="onKey"
      />
      <Transition name="fade">
        <span v-if="badge" class="sbb">{{ badge }}</span>
      </Transition>
    </div>

    <div v-if="rows.length" id="sb-list" class="sbr" role="listbox" aria-label="Matches">
      <template v-for="(r, i) in rows" :key="r.key">
        <div v-if="r.group" class="sbg" role="presentation">{{ r.group }}</div>
        <div
          :id="`sb-opt-${r.key}`"
          class="sbrow"
          :class="{ sel: i === selected, c: r.compact }"
          role="option"
          :aria-selected="i === selected"
          @mousemove="selected = i"
          @click="activate(r)"
        >
          <span v-if="r.match.identicon" class="idt" aria-hidden="true">
            <i
              v-for="(c, j) in r.match.identicon.slice(0, 9)"
              :key="j"
              :style="{ background: c >= 0 ? `var(--identicon-${c % 6})` : 'transparent' }"
            />
          </span>
          <span v-else class="sbt tile" aria-hidden="true">{{ tile(r) }}</span>
          <div class="sbx">
            <div class="sbn">{{ r.match.title }}</div>
            <div v-if="r.match.subtitle" class="sbs">
              <span
                v-if="r.match.tone && r.match.tone !== 'neutral'"
                class="dot"
                :class="{
                  g: r.match.tone === 'success',
                  a: r.match.tone === 'warning',
                  r: r.match.tone === 'danger',
                }"
              />
              <span class="sbst">{{ r.match.subtitle }}</span>
            </div>
          </div>
          <span class="sbm">
            <span v-for="c in r.match.chips ?? []" :key="c" class="hint">{{ c }}</span>
            <span v-if="r.match.preview" class="ans tnum">{{ r.match.preview }}</span>
            <span v-if="i === selected" class="kg act"
              ><kbd>↵</kbd
              ><span v-if="r.match.actionLabel" class="al">{{ r.match.actionLabel }}</span></span
            >
          </span>
        </div>
      </template>
    </div>

    <div v-else-if="showEmpty" class="sbn0" role="status">
      <div class="sbn0t">No tool matches “{{ query.trim() }}”.</div>
      <div class="tp">Try pasting a JWT, a Bearer header or a curl command.</div>
    </div>

    <div v-if="rows.length" class="sbh" data-tauri-drag-region>
      <span><b>↵</b>Open</span><span><b>⇥</b>Next</span><span><b>Esc</b>Hide</span>
    </div>
  </div>
</template>

<style scoped>
.sb {
  width: var(--size-bar-width);
  max-width: 100%;
  margin: 0 auto;
  border-radius: var(--radius-xl);
  overflow: hidden;
}
.sbi {
  height: var(--size-bar-input);
  display: flex;
  align-items: center;
  gap: var(--space-1);
  padding: 0 var(--space-2);
  color: var(--text-1);
}
.sbi svg {
  width: 24px;
  height: 24px;
  flex: none;
  color: var(--text-3);
}
.sbin {
  flex: 1;
  min-width: 0;
  height: 100%;
  background: transparent;
  border: 0;
  outline: 0;
  padding: 0;
  color: var(--text-1);
  font: 400 var(--font-3xl)/1 var(--sans);
  letter-spacing: -0.01em;
  caret-color: var(--accent-hover);
  text-overflow: ellipsis;
}
.sbin.typed {
  font: 400 var(--font-2xl)/1 var(--mono);
  letter-spacing: 0;
}
.sbin::placeholder {
  color: var(--text-3);
}
.sbb {
  margin-left: auto;
  flex: none;
  display: inline-flex;
  align-items: center;
  height: 24px;
  padding: 0 var(--space-1);
  border-radius: var(--radius-sm);
  background: var(--accent-a16);
  border: 1px solid var(--accent-a32);
  color: var(--text-accent);
  font: 500 var(--font-xs)/1 var(--mono);
  letter-spacing: 0.04em;
}
.sbr {
  border-top: 1px solid var(--border);
  padding: var(--space-1);
  max-height: 424px;
  overflow-y: auto;
  animation: rise 120ms ease-out;
}
.sbg {
  padding: var(--space-1) var(--space-1) var(--space-0_5);
  font-size: var(--font-xs);
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--text-3);
  font-weight: 500;
}
.sbrow {
  height: 48px;
  border-radius: var(--radius-md);
  display: flex;
  align-items: center;
  gap: var(--space-1);
  padding: 0 var(--space-1);
  position: relative;
  cursor: default;
  transition:
    background var(--ease),
    box-shadow var(--ease);
}
.sbrow.c {
  height: 40px;
}
.sbrow.c .sbt {
  width: 24px;
  height: 24px;
  border-radius: var(--radius-sm);
  font-size: var(--font-2xs);
}
.sbrow.sel {
  background: linear-gradient(90deg, var(--accent-a16), var(--accent-a07)), var(--white-a04);
  box-shadow: inset 0 0 0 1px var(--white-a05);
}
.sbrow::before {
  content: '';
  position: absolute;
  left: 0;
  top: 9px;
  bottom: 9px;
  width: 2px;
  border-radius: var(--radius-sm);
  background: var(--accent-hover);
  opacity: 0;
  transform: scaleY(0.4);
  transition:
    opacity var(--ease),
    transform var(--ease);
}
.sbrow.sel::before {
  opacity: 1;
  transform: none;
}
.sbt {
  gap: var(--space-1);
}
.sbrow.sel .sbt {
  background: var(--accent-a24);
  border-color: var(--accent-a50);
  color: var(--text-accent);
}
.idt {
  display: grid;
  grid-template-columns: repeat(3, 6px);
  grid-auto-rows: 6px;
  gap: var(--space-0_5);
  margin: 0 var(--space-0_5);
  flex: none;
}
.idt i {
  border-radius: var(--radius-sm);
}
.sbx {
  min-width: 0;
  flex: 1;
  line-height: 1.25;
}
.sbn {
  font-size: var(--font-md);
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.sbrow.c .sbn {
  font-size: var(--font-md);
}
.sbs {
  font-size: var(--font-xs);
  color: var(--text-2);
  display: flex;
  align-items: center;
  gap: var(--space-0_5);
  min-width: 0;
}
.sbst {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.sbm {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: var(--space-1);
  color: var(--text-2);
  font-size: var(--font-sm);
  flex: none;
  white-space: nowrap;
}
.hint {
  color: var(--text-accent);
  font-size: var(--font-xs);
}
.ans {
  font: 500 var(--font-2xl)/1 var(--mono);
  color: var(--text-1);
}
.act {
  gap: var(--space-0_5);
  animation: fade 120ms ease-out;
}
.sbh {
  border-top: 1px solid var(--border);
  height: 32px;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: 0 var(--space-2);
  font-size: var(--font-xs);
  color: var(--text-3);
  animation: fade 200ms ease-out 40ms backwards;
}
.sbh b {
  font-weight: 500;
  font-family: var(--mono);
  color: var(--text-2);
  margin-right: var(--space-0_5);
}
.sbn0 {
  padding: var(--space-3) var(--space-2);
  text-align: center;
  color: var(--text-2);
  border-top: 1px solid var(--border);
  animation: rise 120ms ease-out;
}
.sbn0t {
  color: var(--text-1);
  font-weight: 500;
}
.sbn0 .tp {
  margin-top: var(--space-0_5);
  color: var(--text-3);
  font-size: var(--font-xs);
}
.fade-enter-active,
.fade-leave-active {
  transition: opacity var(--ease);
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
@keyframes fade {
  from {
    opacity: 0;
  }
}
@keyframes rise {
  from {
    opacity: 0;
    transform: translateY(-3px);
  }
}
</style>
