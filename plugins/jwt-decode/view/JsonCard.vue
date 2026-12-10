<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import {
  expiryStatus,
  formatLocal,
  formatLocalIso,
  formatUtc,
  relativeTime,
  toEpochSeconds,
} from '../core'

const props = defineProps<{
  title: string
  swatch: string
  value: unknown
  copyLabel: string
  /** Show ISO-date pills next to top-level exp/nbf/iat/auth_time numbers. */
  datePills?: boolean
}>()
const emit = defineEmits<{ (e: 'copy', text: string): void }>()

type Kind = 'k' | 's' | 'n' | 'b' | 'x' | 'p'
interface Seg {
  k: Kind
  t: string
  tone?: 'ok' | 'bad'
  tip?: string
}
const DATE_KEYS = new Set(['exp', 'nbf', 'iat', 'auth_time'])
function pillFor(key: string, raw: number): Seg | undefined {
  const sec = toEpochSeconds(raw)
  if (sec === undefined) return undefined
  const iso = formatLocalIso(sec)
  const now = Date.now()
  const tone =
    key === 'exp' ? (expiryStatus({ exp: sec }, now).state === 'expired' ? 'bad' : 'ok') : undefined
  return {
    k: 'p',
    t: iso,
    tone,
    tip: `${formatLocal(sec)} · ${formatUtc(sec)} (${relativeTime(sec, now)})`,
  }
}
const TOKEN = /("(?:\\.|[^"\\])*")(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g

const text = computed(() => JSON.stringify(props.value, null, 2) ?? '')
const segs = computed(() => {
  const out: Seg[] = []
  const s = text.value
  let last = 0
  let pending: Seg | undefined
  let topKey = false
  let keyName = ''
  let continue_ = false
  // Text between tokens: a pending pill goes after the trailing comma.
  const pushGap = (g: string) => {
    if (pending && g.startsWith(',')) {
      out.push({ k: 'x', t: ',' })
      flush()
      if (g.length > 1) out.push({ k: 'x', t: g.slice(1) })
    } else {
      flush()
      out.push({ k: 'x', t: g })
    }
  }
  const flush = () => {
    if (pending) out.push(pending)
    pending = undefined
  }
  for (const m of s.matchAll(TOKEN)) {
    const i = m.index ?? 0
    if (i > last) pushGap(s.slice(last, i))
    if (m[1] !== undefined) {
      if (m[2] !== undefined) {
        out.push({ k: 'k', t: m[1] }, { k: 'x', t: m[2] })
        topKey = props.datePills === true && s.slice(i - 3, i) === '\n  '
        keyName = topKey ? (m[1].slice(1, -1) as string) : ''
        continue_ = true
      } else out.push({ k: 's', t: m[1] })
    } else {
      const isNum = /^-?\d/.test(m[0])
      out.push({ k: isNum ? 'n' : 'b', t: m[0] })
      if (isNum && topKey && DATE_KEYS.has(keyName)) pending = pillFor(keyName, Number(m[0]))
    }
    if (!continue_) topKey = false
    continue_ = false
    last = i + m[0].length
  }
  if (last < s.length) pushGap(s.slice(last))
  flush()
  return out
})

const copied = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
function copy() {
  emit('copy', text.value)
  copied.value = true
  clearTimeout(timer)
  timer = setTimeout(() => (copied.value = false), 1500)
}
onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <div class="card jc">
    <div class="ch">
      <span class="lbl"><span class="sw" :style="{ background: swatch }" />{{ title }}</span>
      <button
        class="btn gh sm cp"
        :class="{ ok: copied }"
        type="button"
        :title="copyLabel"
        :aria-label="copyLabel"
        @click="copy"
      >
        <template v-if="copied">✓ Copied</template>
        <svg
          v-else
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
      </button>
    </div>
    <pre
      class="json"
    ><template v-for="(s, i) in segs" :key="i"><span v-if="s.k === 'p'" class="dp" :class="s.tone" :title="s.tip">{{ s.t }}</span><span v-else :class="'j' + s.k">{{ s.t }}</span></template></pre>
  </div>
</template>

<style scoped>
.jc {
  overflow: hidden;
  min-width: 0;
  border-radius: var(--radius-md);
}
.ch {
  height: 32px;
  padding: 0 var(--space-1) 0 var(--space-2);
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-bottom: 1px solid var(--border);
}
.lbl {
  display: flex;
  gap: var(--space-1);
  align-items: center;
  font-size: var(--font-xs);
  letter-spacing: 0.02em;
  text-transform: uppercase;
  color: var(--text-3);
  font-weight: 500;
}
.sw {
  width: 8px;
  height: 8px;
  border-radius: var(--radius-sm);
}
.cp {
  min-width: 24px;
  justify-content: center;
}
.cp.ok {
  color: var(--tone-ok);
}
.json {
  margin: 0;
  padding: var(--space-1) var(--space-2);
  font: var(--font-xs)/1.55 var(--mono);
  color: var(--text-2);
  white-space: pre;
  overflow-x: auto;
  user-select: text;
}
.dp {
  display: inline-block;
  margin-inline-start: var(--space-1);
  padding: 0 var(--space-1);
  border-radius: var(--radius-pill);
  background: var(--white-a06);
  color: var(--text-3);
  font-size: var(--font-2xs);
  line-height: 1.4;
  white-space: pre;
  user-select: none;
}
.dp.ok {
  background: var(--ok-a12);
  color: var(--tone-ok);
}
.dp.bad {
  background: var(--danger-a12);
  color: var(--tone-danger);
}
.jk {
  color: var(--syntax-key);
}
.js {
  color: var(--syntax-string);
}
.jn {
  color: var(--syntax-number);
}
.jb {
  color: var(--seg-payload);
}
</style>
