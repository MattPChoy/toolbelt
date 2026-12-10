<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted } from 'vue'
import type { HostApi, ToolbeltPlugin } from '@toolbelt/api'

const props = defineProps<{
  plugin: ToolbeltPlugin
  host: HostApi
  payload?: unknown
  toast: string | null
}>()
const emit = defineEmits<{ (e: 'back'): void; (e: 'hide'): void }>()

const icon = computed(
  () => props.plugin.manifest.icon ?? props.plugin.manifest.name.slice(0, 2).toUpperCase(),
)

const View = computed(() => {
  const load = props.plugin.view
  if (!load) return null
  return defineAsyncComponent(async () => {
    const m = await load()
    return 'default' in m && m.default ? m.default : (m as never)
  })
})

function isEditable(el: Element | null): boolean {
  return (
    el instanceof HTMLElement &&
    (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
  )
}

// Views handle Esc themselves via stopPropagation / preventDefault (popovers,
// menus, search). Otherwise Esc first blurs a focused text field, then hides.
function onKey(e: KeyboardEvent) {
  if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return
  e.preventDefault()
  const field = [e.target, document.activeElement].find(
    (el): el is HTMLElement => el instanceof Element && isEditable(el),
  )
  if (field) field.blur()
  else emit('hide')
}
onMounted(() => document.addEventListener('keydown', onKey))
onBeforeUnmount(() => document.removeEventListener('keydown', onKey))
</script>

<template>
  <div class="tf glass">
    <header class="tb" data-tauri-drag-region>
      <span class="crumb" data-tauri-drag-region>
        <button class="btn gh sm" type="button" @click="emit('back')">← Toolbelt</button>
        <span class="sep" data-tauri-drag-region>/</span>
        <span class="tile sm" data-tauri-drag-region>{{ icon }}</span>
        <span class="nm" data-tauri-drag-region>{{ plugin.manifest.name }}</span>
      </span>
    </header>
    <main class="body">
      <component :is="View" v-if="View" :host="host" :payload="payload" />
      <div v-else class="none">This tool has no view.</div>
    </main>
    <div class="toasts" aria-live="polite">
      <Transition name="toast">
        <div v-if="toast" :key="toast" class="toast glass-menu">{{ toast }}</div>
      </Transition>
    </div>
  </div>
</template>

<style scoped>
.tf {
  position: fixed;
  inset: 0;
  display: flex;
  flex-direction: column;
  border-radius: var(--radius-window);
  overflow: hidden;
  animation: in 160ms ease-out;
}
.tb {
  height: var(--size-titlebar);
  display: flex;
  align-items: center;
  padding: 0 var(--space-2);
  border-bottom: 1px solid var(--border);
  background: var(--glass-fill);
  flex: none;
}
.crumb {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  color: var(--text-2);
}
.sep {
  color: var(--text-3);
}
.nm {
  color: var(--text-1);
  font-weight: 500;
}
.body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  position: relative;
  user-select: text;
}
.none {
  padding: var(--space-5);
  color: var(--text-3);
  text-align: center;
}
.toasts {
  position: absolute;
  left: 0;
  right: 0;
  bottom: var(--space-3);
  display: flex;
  justify-content: center;
  pointer-events: none;
}
.toast-enter-active,
.toast-leave-active {
  transition:
    opacity 160ms,
    transform 160ms;
}
.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(6px);
}
@keyframes in {
  from {
    opacity: 0;
    transform: scale(0.99);
  }
}
</style>
