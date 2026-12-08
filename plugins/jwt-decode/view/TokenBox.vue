<script setup lang="ts">
import { computed, ref } from 'vue'

const props = defineProps<{ modelValue: string; badSegment?: number | null; invalid?: boolean }>()
const emit = defineEmits<{
  (e: 'update:modelValue', v: string): void
  (e: 'pasted', text: string): void
}>()

const el = ref<HTMLTextAreaElement>()
const focused = ref(false)

const parts = computed(() => props.modelValue.split('.'))

function onInput(e: Event) {
  emit('update:modelValue', (e.target as HTMLTextAreaElement).value)
}
function onPaste(e: ClipboardEvent) {
  const text = e.clipboardData?.getData('text')
  if (!text) return
  e.preventDefault()
  emit('pasted', text)
}
defineExpose({ focus: () => el.value?.focus() })
</script>

<template>
  <div class="tok" :class="{ f: focused, bad: invalid }">
    <pre
      class="hl"
      aria-hidden="true"
    ><template v-for="(p, i) in parts" :key="i"><span v-if="i > 0" class="dt">.</span><span :class="[i === 0 ? 'h' : i === 1 ? 'p' : 's', { wavy: badSegment === Math.min(i + 1, 3) }]">{{ p }}</span></template>{{ '\n' }}</pre>
    <textarea
      ref="el"
      class="ta"
      :value="modelValue"
      spellcheck="false"
      autocomplete="off"
      autocapitalize="off"
      aria-label="Encoded token"
      placeholder="Paste a token"
      @input="onInput"
      @paste="onPaste"
      @focus="focused = true"
      @blur="focused = false"
    />
  </div>
</template>

<style scoped>
.tok {
  position: relative;
  background: var(--glass-fill);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-md);
  transition:
    border-color var(--ease),
    box-shadow var(--ease);
}
.tok:hover {
  border-color: var(--border-hover);
}
.tok.f {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-a22);
}
.tok.bad {
  border-color: var(--danger-a50);
}
.tok.bad.f {
  box-shadow: 0 0 0 3px var(--danger-a16);
}
.hl,
.ta {
  margin: 0;
  padding: var(--space-2);
  font: var(--font-sm)/1.65 var(--mono);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: break-all;
  letter-spacing: 0;
  tab-size: 4;
}
.hl {
  color: var(--text-1);
  pointer-events: none;
  min-height: 3.3em;
}
.ta {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  resize: none;
  overflow: hidden;
  border: 0;
  outline: 0;
  background: transparent;
  color: transparent;
  caret-color: var(--text-1);
  border-radius: var(--radius-md);
}
.ta::selection {
  background: var(--accent-a45);
  color: transparent;
}
.ta::placeholder {
  color: var(--text-3);
}
.h {
  color: var(--seg-header);
}
.p {
  color: var(--seg-payload);
}
.s {
  color: var(--seg-signature);
}
.dt {
  color: var(--text-3);
}
.wavy {
  text-decoration: underline wavy var(--tone-danger);
  text-underline-offset: 4px;
}
</style>
