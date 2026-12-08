<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { expiryStatus, fingerprint, type ExpiryState } from '../core'
import { entryInfo, type HistoryEntry, type HistoryGroup } from '../history'
import Identicon from './Identicon.vue'

export type StatusFilter = 'all' | 'valid' | 'expired'

const props = defineProps<{
  groups: HistoryGroup[]
  total: number
  selectedId: string | null
  now: number
  query: string
  filter: StatusFilter
  mod: string
}>()
const emit = defineEmits<{
  (e: 'update:query', v: string): void
  (e: 'update:filter', v: StatusFilter): void
  (e: 'select', id: string): void
  (e: 'new'): void
  (e: 'pin', id: string): void
  (e: 'remove', id: string): void
  (e: 'clear'): void
}>()

const search = ref<HTMLInputElement>()
const menuEl = ref<HTMLElement>()
const menuBtn = ref<HTMLElement>()
const menuOpen = ref(false)
const confirming = ref(false)

const FILTERS: { id: StatusFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'valid', label: 'Valid' },
  { id: 'expired', label: 'Expired' },
]

function meta(e: HistoryEntry) {
  const info = entryInfo(e)
  if (!info) return null
  const st = expiryStatus(info.decoded.payload, props.now)
  const label = st.state === 'not-yet-valid' ? 'not valid yet' : st.label
  const color: Record<ExpiryState, string> = {
    valid: 'var(--tone-ok)',
    expired: 'var(--tone-danger)',
    'no-exp': 'var(--text-3)',
    'not-yet-valid': 'var(--tone-warn)',
  }
  return {
    info,
    label,
    color: color[st.state],
    alg: info.decoded.alg || '—',
    fp: fingerprint(e.token),
  }
}

function closeMenu(): boolean {
  if (!menuOpen.value) return false
  menuOpen.value = false
  confirming.value = false
  return true
}
function toggleMenu() {
  if (menuOpen.value) closeMenu()
  else menuOpen.value = true
}
function onDocDown(e: PointerEvent) {
  if (!menuOpen.value) return
  const t = e.target as Node
  if (menuEl.value?.contains(t) || menuBtn.value?.contains(t)) return
  closeMenu()
}
function onSearchEsc(e: KeyboardEvent) {
  if (props.query) {
    e.preventDefault()
    e.stopPropagation()
    emit('update:query', '')
  }
}
function doClear() {
  emit('clear')
  closeMenu()
}

onMounted(() => document.addEventListener('pointerdown', onDocDown, true))
onBeforeUnmount(() => document.removeEventListener('pointerdown', onDocDown, true))
defineExpose({ closeMenu, focusSearch: () => search.value?.focus(), searchEl: search })
</script>

<template>
  <aside class="side">
    <div class="sh">
      <button class="btn sm new" type="button" @click="emit('new')">
        <span>+ New</span
        ><span class="kg"
          ><kbd>{{ mod }}</kbd
          ><kbd>N</kbd></span
        >
      </button>
      <label class="in" :class="{ dim: !total }">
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
        <input
          ref="search"
          class="sin"
          type="text"
          placeholder="Search tokens"
          aria-label="Search tokens"
          spellcheck="false"
          autocomplete="off"
          :value="query"
          @input="emit('update:query', ($event.target as HTMLInputElement).value)"
          @keydown.esc="onSearchEsc"
        />
        <span class="kg"
          ><kbd>{{ mod }}</kbd
          ><kbd>F</kbd></span
        >
      </label>
      <div class="seg" role="tablist" aria-label="Filter by status">
        <button
          v-for="f in FILTERS"
          :key="f.id"
          type="button"
          role="tab"
          :aria-selected="filter === f.id"
          :class="{ on: filter === f.id }"
          @click="emit('update:filter', f.id)"
        >
          {{ f.label }}
        </button>
      </div>
    </div>

    <div class="sl">
      <div v-if="!total" class="none">
        <div class="nt">No tokens yet.</div>
        <div>Decoded tokens appear here.</div>
      </div>
      <div v-else-if="!groups.length" class="none"><div class="nt">No matches.</div></div>
      <template v-for="g in groups" :key="g.name">
        <div class="lbl">
          <svg v-if="g.name === 'Pinned'" class="pin" viewBox="0 0 16 16" fill="currentColor">
            <path
              d="M9.5 1.5l5 5-2 .8-2.6 2.6.3 3.4-1.2 1.2-2.9-2.9-4.1 4.1-.7-.7 4.1-4.1L2.5 7.3l1.2-1.2 3.4.3 2.6-2.6z"
            /></svg
          >{{ g.name }}
        </div>
        <template v-for="e in g.entries" :key="e.id">
          <div
            v-if="meta(e)"
            class="row"
            :class="{ sel: e.id === selectedId }"
            role="button"
            tabindex="-1"
            :aria-current="e.id === selectedId"
            @click="emit('select', e.id)"
          >
            <Identicon :token="e.token" :size="16" class="rid" />
            <div class="tx">
              <div class="l">
                <span v-if="e.title" class="idlb">{{ e.title }}</span>
                <span v-else-if="meta(e)!.info.label.source === 'fingerprint'" class="idlb dimmed"
                  >Token <span class="sx">…{{ fingerprint(e.token) }}</span></span
                >
                <span v-else class="idlb" :class="{ sx: meta(e)!.info.label.mono }">{{
                  meta(e)!.info.label.text
                }}</span>
                <svg
                  v-if="e.notes"
                  class="ng"
                  viewBox="0 0 10 9"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.2"
                  stroke-linecap="round"
                >
                  <path d="M1 1.5h8M1 4.5h8M1 7.5h5" />
                </svg>
                <svg
                  v-if="e.pinned && g.name !== 'Pinned'"
                  class="pin"
                  viewBox="0 0 16 16"
                  fill="currentColor"
                >
                  <path
                    d="M9.5 1.5l5 5-2 .8-2.6 2.6.3 3.4-1.2 1.2-2.9-2.9-4.1 4.1-.7-.7 4.1-4.1L2.5 7.3l1.2-1.2 3.4.3 2.6-2.6z"
                  />
                </svg>
              </div>
              <div class="m">
                <span :style="{ color: meta(e)!.color }">{{ meta(e)!.label }}</span><span
                  class="ctr"
                  >·</span
                ><span>{{ meta(e)!.alg }}</span
                ><span class="ctr">·</span><span class="idf">…{{ meta(e)!.fp }}</span>
              </div>
            </div>
            <span class="ra">
              <button
                class="btn gh ic"
                type="button"
                :title="e.pinned ? 'Unpin' : 'Pin'"
                :aria-label="e.pinned ? 'Unpin' : 'Pin'"
                @click.stop="emit('pin', e.id)"
              >
                <svg class="pin" viewBox="0 0 16 16" fill="currentColor">
                  <path
                    d="M9.5 1.5l5 5-2 .8-2.6 2.6.3 3.4-1.2 1.2-2.9-2.9-4.1 4.1-.7-.7 4.1-4.1L2.5 7.3l1.2-1.2 3.4.3 2.6-2.6z"
                  />
                </svg>
              </button>
              <button
                class="btn gh ic del"
                type="button"
                title="Delete"
                aria-label="Delete"
                @click.stop="emit('remove', e.id)"
              >
                ×
              </button>
            </span>
          </div>
        </template>
      </template>
    </div>

    <div class="sf">
      <span class="lk"><span class="lkg" />Stored locally</span>
      <button
        ref="menuBtn"
        class="btn gh ic sm"
        type="button"
        title="More: Clear history, Settings"
        aria-haspopup="menu"
        :aria-expanded="menuOpen"
        @click="toggleMenu"
      >
        …
      </button>
      <div v-if="menuOpen" ref="menuEl" class="menu glass-menu" role="menu">
        <template v-if="!confirming">
          <div class="sublbl">Filter</div>
          <button
            v-for="f in FILTERS"
            :key="f.id"
            class="mi"
            type="button"
            role="menuitemradio"
            :aria-checked="filter === f.id"
            @click="emit('update:filter', f.id)"
          >
            <span class="ck">{{ filter === f.id ? '✓' : '' }}</span>{{ f.label }}
          </button>
          <hr />
          <button
            class="mi d"
            type="button"
            role="menuitem"
            :disabled="!total"
            @click="confirming = true"
          >
            Clear history…
          </button>
          <button class="mi" type="button" role="menuitem" disabled>
            Settings<span class="soon">coming soon</span>
          </button>
        </template>
        <div v-else class="confirm" role="alertdialog" aria-label="Confirm clear history">
          <p>
            Delete all {{ total }} saved {{ total === 1 ? 'token' : 'tokens' }}? This cannot be
            undone.
          </p>
          <div class="cb">
            <button class="btn sm" type="button" @click="confirming = false">Cancel</button>
            <button class="btn sm dng" type="button" @click="doClear">Delete all</button>
          </div>
        </div>
      </div>
    </div>
  </aside>
</template>

<style scoped>
.side {
  width: var(--size-sidebar);
  border-right: 1px solid var(--border);
  background: var(--glass-fill);
  display: flex;
  flex-direction: column;
  flex: none;
  min-height: 0;
  position: relative;
}
.sh {
  padding: var(--space-1);
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  border-bottom: 1px solid var(--border);
  flex: none;
}
.new {
  height: 32px;
  justify-content: space-between;
  width: 100%;
}
.in {
  height: 32px;
  border-radius: var(--radius-sm);
  background: var(--black-a40);
  border: 1px solid var(--border-strong);
  padding: 0 var(--space-1);
  display: flex;
  align-items: center;
  gap: var(--space-1);
  color: var(--text-3);
  transition:
    border-color var(--ease),
    box-shadow var(--ease),
    opacity var(--ease);
}
.in:hover {
  border-color: var(--border-hover);
}
.in:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-a28);
}
.in.dim {
  opacity: 0.6;
}
.sin {
  flex: 1;
  min-width: 0;
  background: transparent;
  border: 0;
  outline: 0;
  color: var(--text-1);
  font: inherit;
  font-size: var(--font-sm);
  padding: 0;
}
.sin::placeholder {
  color: var(--text-3);
}
.in .kg {
  transition: opacity var(--ease);
}
.in:focus-within .kg {
  opacity: 0;
}
.seg {
  display: flex;
  background: var(--black-a40);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  padding: var(--space-0_5);
  height: 24px;
}
.seg button {
  flex: 1;
  border: 0;
  background: transparent;
  border-radius: var(--radius-sm);
  color: var(--text-2);
  font-size: var(--font-xs);
  font-weight: 500;
  cursor: pointer;
  padding: 0 var(--space-1);
  transition:
    background var(--ease),
    color var(--ease);
}
.seg button:hover {
  color: var(--text-1);
}
.seg button.on {
  background: var(--white-a08);
  color: var(--text-1);
}
.sl {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: var(--space-0_5) var(--space-1) var(--space-1);
  display: flex;
  flex-direction: column;
  gap: var(--space-0_5);
  scrollbar-width: thin;
}
.none {
  margin: auto;
  text-align: center;
  color: var(--text-2);
  padding: var(--space-2);
  font-size: var(--font-sm);
  display: flex;
  flex-direction: column;
  gap: var(--space-0_5);
}
.nt {
  font-weight: 500;
  color: var(--text-1);
  font-size: var(--font-md);
}
.lbl {
  padding: var(--space-1) var(--space-1) var(--space-0_5);
  display: flex;
  align-items: center;
  gap: var(--space-0_5);
  font-size: var(--font-xs);
  letter-spacing: 0.02em;
  text-transform: uppercase;
  color: var(--text-3);
  font-weight: 500;
}
.pin {
  width: 8px;
  height: 8px;
  flex: none;
  color: var(--text-3);
}
.row {
  min-height: 48px;
  padding: var(--space-1) var(--space-1);
  border-radius: var(--radius-sm);
  display: flex;
  align-items: flex-start;
  gap: var(--space-1);
  position: relative;
  cursor: default;
  transition: background var(--ease);
}
.row:hover {
  background: var(--white-a08);
}
.row.sel {
  background: var(--glass-fill-hover);
}
.row::before {
  content: '';
  position: absolute;
  left: 0;
  top: 6px;
  bottom: 6px;
  width: 2px;
  border-radius: var(--radius-sm);
  background: var(--accent-hover);
  opacity: 0;
  transition: opacity var(--ease);
}
.row.sel::before {
  opacity: 1;
}
.rid {
  margin-top: var(--space-0_5);
}
.tx {
  min-width: 0;
  flex: 1;
}
.l {
  font-weight: 500;
  font-size: var(--font-sm);
  white-space: nowrap;
  overflow: hidden;
  display: flex;
  align-items: center;
  gap: var(--space-0_5);
  line-height: 1.5;
}
.idlb {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.idlb.dimmed {
  color: var(--text-2);
}
.sx {
  font-family: var(--mono);
  font-weight: 400;
}
.dimmed .sx {
  color: var(--text-3);
}
.idlb.sx {
  color: var(--text-2);
}
.ng {
  width: 8px;
  height: 8px;
  flex: none;
  color: var(--text-3);
}
.m {
  color: var(--text-2);
  font-size: var(--font-xs);
  display: flex;
  align-items: center;
  gap: var(--space-0_5);
  white-space: nowrap;
  overflow: hidden;
  min-width: 0;
  font-variant-numeric: tabular-nums;
  line-height: 1.5;
}
.ctr {
  color: var(--text-3);
}
.idf {
  font-family: var(--mono);
  color: var(--text-3);
}
.m > span {
  flex: none;
}
.m > span:first-child {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ra {
  position: absolute;
  right: 6px;
  top: 6px;
  display: flex;
  gap: var(--space-0_5);
  padding: var(--space-0_5);
  border-radius: var(--radius-sm);
  background: var(--white-a08);
  border: 1px solid var(--border-strong);
  box-shadow: 0 2px 8px var(--black-a40);
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--ease);
}
.row:hover .ra {
  opacity: 1;
  pointer-events: auto;
}
.ra .btn {
  width: 24px;
  height: 24px;
  padding: 0;
  justify-content: center;
  font-size: var(--font-md);
}
.ra .btn:hover {
  background: var(--white-a08);
}
.ra .del {
  color: var(--tone-danger);
}
.sf {
  height: 40px;
  border-top: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 var(--space-1) 0 var(--space-2);
  color: var(--text-3);
  font-size: var(--font-xs);
  flex: none;
  position: relative;
}
.lk {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
}
.lkg {
  display: inline-block;
  width: 10px;
  height: 8px;
  border: 1.5px solid currentColor;
  border-radius: var(--radius-sm);
  position: relative;
  margin-top: var(--space-0_5);
}
.lkg::before {
  content: '';
  position: absolute;
  left: 0;
  top: -6px;
  width: 5px;
  height: 4px;
  border: 1.5px solid currentColor;
  border-bottom: 0;
  border-radius: var(--radius-sm) var(--radius-sm) 0 0;
}
.sf .btn.ic {
  width: 32px;
  padding: 0;
  justify-content: center;
  font-size: var(--font-lg);
}
.menu {
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: 40px;
  border-radius: var(--radius-lg);
  padding: var(--space-0_5);
  z-index: 4;
  font-size: var(--font-sm);
  color: var(--text-1);
  animation: pop 120ms ease-out;
}
.mi {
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
  text-align: left;
  cursor: pointer;
  font-size: var(--font-sm);
  transition: background var(--ease);
}
.mi:hover:not(:disabled) {
  background: var(--white-a08);
}
.mi:disabled {
  color: var(--text-3);
  cursor: default;
}
.mi.d:not(:disabled) {
  color: var(--tone-danger);
}
.ck {
  width: 10px;
  color: var(--accent-hover);
}
.soon {
  margin-left: auto;
  font-size: var(--font-2xs);
  color: var(--text-3);
}
.sublbl {
  padding: var(--space-0_5) var(--space-1) var(--space-0_5);
  font-size: var(--font-xs);
  color: var(--text-3);
  text-transform: uppercase;
  letter-spacing: 0.02em;
}
hr {
  border: 0;
  border-top: 1px solid var(--border);
  margin: var(--space-0_5) 0;
}
.confirm {
  padding: var(--space-1);
}
.confirm p {
  margin: 0 0 var(--space-1);
  line-height: 1.4;
  color: var(--text-1);
}
.cb {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-0_5);
}
@keyframes pop {
  from {
    opacity: 0;
    transform: translateY(3px);
  }
}
</style>
