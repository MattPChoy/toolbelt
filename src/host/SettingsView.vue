<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { inTauri } from './hostApi'
import {
  acceleratorFromEvent,
  currentPlatform,
  formatAccelerator,
  modifiersFromEvent,
  shortcutBackend,
  type Platform,
  type ShortcutBackend,
} from './settings'

const props = defineProps<{ backend?: ShortcutBackend; platform?: Platform }>()
const emit = defineEmits<{ (e: 'back'): void }>()

const api = props.backend ?? shortcutBackend()
const platform = props.platform ?? currentPlatform()
const desktop = inTauri()
const needed = formatAccelerator('Ctrl+Alt+Super', platform)
const prompt = `Press the new shortcut, using ${needed[0]}, ${needed[1]} or ${needed[2]}. Esc cancels.`

const current = ref('')
const fallback = ref('')
const recording = ref(false)
const busy = ref(false)
const held = ref<string[]>([])
const status = ref('')
const saved = ref(false)
const error = ref('')
const changeBtn = ref<HTMLButtonElement>()
const cancelBtn = ref<HTMLButtonElement>()
let pending: string | null = null

const keys = computed(() => (current.value ? formatAccelerator(current.value, platform) : []))
const liveKeys = computed(() => formatAccelerator(held.value.join('+'), platform))
const isDefault = computed(() => current.value !== '' && current.value === fallback.value)

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

function say(text: string, ok = false) {
  status.value = text
  saved.value = ok
}

async function load() {
  try {
    const info = await api.get()
    current.value = info.current
    fallback.value = info.default
  } catch (e) {
    error.value = message(e)
  }
}

function listen(on: boolean) {
  if (on) {
    window.addEventListener('keydown', onRecordKey, true)
    window.addEventListener('keyup', onRecordKeyUp, true)
    window.addEventListener('blur', onWindowBlur)
  } else {
    window.removeEventListener('keydown', onRecordKey, true)
    window.removeEventListener('keyup', onRecordKeyUp, true)
    window.removeEventListener('blur', onWindowBlur)
  }
}

/** Leave recording and always give the hotkey back. */
async function finish(): Promise<void> {
  listen(false)
  recording.value = false
  held.value = []
  pending = null
  try {
    await api.resume()
  } catch (e) {
    error.value = message(e)
  }
  await nextTick()
  changeBtn.value?.focus()
}

async function startRecording() {
  error.value = ''
  held.value = []
  pending = null
  say(prompt)
  recording.value = true
  listen(true)
  try {
    await api.suspend()
  } catch (e) {
    error.value = message(e)
  }
  await nextTick()
  cancelBtn.value?.focus()
}

async function cancel() {
  if (!recording.value) return
  say('')
  await finish()
}

async function apply(accelerator: string, done: string) {
  busy.value = true
  error.value = ''
  try {
    current.value = await api.set(accelerator)
    say(done, true)
  } catch (e) {
    say('')
    error.value = message(e)
  } finally {
    busy.value = false
  }
}

async function commit(accelerator: string) {
  listen(false)
  recording.value = false
  await apply(accelerator, 'Shortcut saved.')
  await finish()
}

function swallow(e: KeyboardEvent) {
  e.preventDefault()
  e.stopImmediatePropagation()
}

function onRecordKey(e: KeyboardEvent) {
  swallow(e)
  if (e.key === 'Escape') {
    void cancel()
    return
  }
  if (e.repeat) return
  const acc = acceleratorFromEvent(e)
  pending = acc
  held.value = acc ? acc.split('+') : modifiersFromEvent(e)
}

// Commit on release, so the new hotkey is not live while its keys are still down.
function onRecordKeyUp(e: KeyboardEvent) {
  swallow(e)
  if (pending) void commit(pending)
  else held.value = modifiersFromEvent(e)
}

function onWindowBlur() {
  void cancel()
}

const reset = () => apply(fallback.value, 'Reset to default.')

// Esc (outside recording) goes back to the bar.
function onKey(e: KeyboardEvent) {
  if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return
  e.preventDefault()
  emit('back')
}

onMounted(async () => {
  document.addEventListener('keydown', onKey)
  await load()
  await nextTick()
  changeBtn.value?.focus()
})
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKey)
  if (recording.value) {
    listen(false)
    void api.resume().catch(() => {})
  }
})
</script>

<template>
  <div class="sv glass">
    <header class="hd" data-tauri-drag-region>
      <button class="btn gh sm" type="button" @click="emit('back')">← Toolbelt</button>
      <span class="slash" data-tauri-drag-region>/</span>
      <h1 class="title" data-tauri-drag-region>Settings</h1>
      <span class="kg esc" data-tauri-drag-region aria-hidden="true"><kbd>Esc</kbd></span>
    </header>
    <main class="content">
      <h2 class="group">General</h2>
      <section class="setting" aria-labelledby="sv-shortcut" aria-describedby="sv-shortcut-d">
        <div class="text">
          <h3 id="sv-shortcut" class="label">Global hotkey</h3>
          <p id="sv-shortcut-d" class="help">Opens Toolbelt from anywhere.</p>
        </div>
        <div class="controls">
          <span v-if="recording" class="kg keys rec" aria-hidden="true">
            <kbd v-for="(k, i) in liveKeys" :key="i">{{ k }}</kbd>
            <span v-if="!liveKeys.length" class="wait">…</span>
          </span>
          <span v-else class="kg keys" :aria-label="`Current shortcut: ${keys.join(' ')}`">
            <kbd v-for="(k, i) in keys" :key="i">{{ k }}</kbd>
          </span>
          <button v-if="recording" ref="cancelBtn" class="btn gh sm" type="button" @click="cancel">
            Cancel
          </button>
          <template v-else>
            <button
              ref="changeBtn"
              class="btn sm"
              type="button"
              :disabled="busy"
              @click="startRecording"
            >
              Record new shortcut
            </button>
            <button class="btn gh sm" type="button" :disabled="isDefault || busy" @click="reset">
              Reset to default
            </button>
          </template>
        </div>
      </section>
      <p class="status" :class="{ ok: saved }" role="status" aria-live="polite">{{ status }}</p>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <p v-if="!desktop" class="note">Shortcut changes apply in the desktop app.</p>
    </main>
  </div>
</template>

<style scoped>
.sv {
  width: var(--size-bar-width);
  max-width: 100%;
  height: var(--size-settings-height);
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  border-radius: var(--radius-xl);
  overflow: hidden;
  animation: rise 160ms ease-out;
}
.hd {
  flex: none;
  height: var(--size-titlebar);
  padding: 0 var(--space-2);
  display: flex;
  align-items: center;
  gap: var(--space-1);
  background: var(--glass-fill);
  border-bottom: 1px solid var(--border);
  color: var(--text-2);
}
.esc {
  margin-left: auto;
}
.group {
  margin: 0;
  font-size: var(--font-xs);
  font-weight: 500;
  letter-spacing: 0.02em;
  text-transform: uppercase;
  color: var(--text-3);
}
.slash {
  color: var(--text-3);
}
.title {
  margin: 0;
  font-size: var(--font-md);
  font-weight: 500;
  color: var(--text-1);
}
.content {
  flex: 1;
  min-height: 0;
  padding: var(--space-3);
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
.setting {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: var(--space-2) 0;
  border-bottom: 1px solid var(--border);
}
.text {
  min-width: 0;
}
.label {
  margin: 0;
  font-size: var(--font-lg);
  font-weight: 500;
  color: var(--text-1);
}
.help {
  margin: var(--space-0_5) 0 0;
  font-size: var(--font-sm);
  color: var(--text-3);
}
.controls {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  flex: none;
}
.keys {
  margin-right: var(--space-1);
}
.keys kbd {
  height: var(--size-control-sm);
  min-width: var(--size-control-sm);
  padding: 0 var(--space-1);
  font-size: var(--font-sm);
  color: var(--text-1);
}
.rec kbd {
  border-color: var(--accent-a50);
  background: var(--accent-a16);
}
.wait {
  color: var(--text-3);
}
.btn:disabled {
  opacity: 0.5;
  cursor: default;
}
.status,
.error,
.note {
  margin: 0;
  padding: 0 var(--space-2);
  font-size: var(--font-sm);
}
.status {
  min-height: var(--space-3);
  color: var(--text-2);
}
.status.ok {
  color: var(--tone-ok);
}
.error {
  color: var(--tone-danger);
}
.note {
  margin-top: auto;
  color: var(--text-3);
}
@keyframes rise {
  from {
    opacity: 0;
    transform: scale(0.99);
  }
}
</style>
