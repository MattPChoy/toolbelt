<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'

const props = defineProps<{ title: string; swatch: string; value: unknown; copyLabel: string }>()
const emit = defineEmits<{ (e: 'copy', text: string): void }>()

type Kind = 'k' | 's' | 'n' | 'b' | 'x'
const TOKEN = /("(?:\\.|[^"\\])*")(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g

const text = computed(() => JSON.stringify(props.value, null, 2) ?? '')
const segs = computed(() => {
  const out: { k: Kind; t: string }[] = []
  const s = text.value
  let last = 0
  for (const m of s.matchAll(TOKEN)) {
    const i = m.index ?? 0
    if (i > last) out.push({ k: 'x', t: s.slice(last, i) })
    if (m[1] !== undefined) {
      if (m[2] !== undefined) {
        out.push({ k: 'k', t: m[1] }, { k: 'x', t: m[2] })
      } else out.push({ k: 's', t: m[1] })
    } else out.push({ k: /^-?\d/.test(m[0]) ? 'n' : 'b', t: m[0] })
    last = i + m[0].length
  }
  if (last < s.length) out.push({ k: 'x', t: s.slice(last) })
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
    ><template v-for="(s, i) in segs" :key="i"><span :class="'j' + s.k">{{ s.t }}</span></template></pre>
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
