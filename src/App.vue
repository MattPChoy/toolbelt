<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import type { HostApi, ToolbeltPlugin } from '@toolbelt/api'
import SmartBar from './host/SmartBar.vue'
import ToolFrame from './host/ToolFrame.vue'
import SettingsView from './host/SettingsView.vue'
import { createHostApi } from './host/hostApi'
import {
  enterBarMode,
  enterSettingsMode,
  enterToolMode,
  hideWindow,
  onOpenSettings,
  onSummon,
} from './host/window'
import { inTauri } from './host/hostApi'

const bar = ref<InstanceType<typeof SmartBar>>()
const mode = ref<'bar' | 'tool' | 'settings'>('bar')
const active = shallowRef<ToolbeltPlugin | null>(null)
const payload = shallowRef<unknown>(undefined)
const toast = ref<string | null>(null)
let toastTimer: ReturnType<typeof setTimeout> | undefined
let stopSummon: (() => void) | undefined
let stopSettings: (() => void) | undefined

const hosts = new Map<string, HostApi>()
function hostFor(p: ToolbeltPlugin): HostApi {
  let h = hosts.get(p.manifest.id)
  if (!h) {
    h = createHostApi(p.manifest, {
      toast: showToast,
      back: goBar,
      hide,
    })
    hosts.set(p.manifest.id, h)
  }
  return h
}

function showToast(message: string) {
  toast.value = message
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (toast.value = null), 1600)
}

/** Show a clean bar: the tool is dropped, the query cleared, suggestions refreshed. */
async function goBar() {
  mode.value = 'bar'
  active.value = null
  bar.value?.reset()
  await nextTick()
  await enterBarMode()
  bar.value?.focus()
  await bar.value?.refreshSuggestions()
}

async function hide() {
  await hideWindow()
  // Leave the (hidden) window bar-sized so the next summon does not flash a tool frame.
  bar.value?.reset()
  mode.value = 'bar'
  active.value = null
  await nextTick()
  await enterBarMode()
}

async function openTool(plugin: ToolbeltPlugin, data: unknown) {
  active.value = plugin
  payload.value = data
  mode.value = 'tool'
  await enterToolMode()
}

async function openSettings() {
  if (mode.value === 'settings') return
  mode.value = 'settings'
  active.value = null
  bar.value?.reset()
  await enterSettingsMode()
}

// Ctrl+, / Cmd+, opens Settings from anywhere. Bubble phase, so a recorder or
// view that handled the key first wins.
function onKey(e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing || e.altKey || e.shiftKey) return
  if (!(e.ctrlKey || e.metaKey) || e.key !== ',') return
  e.preventDefault()
  void openSettings()
}

onMounted(async () => {
  window.addEventListener('keydown', onKey)
  await enterBarMode()
  stopSummon = await onSummon(() => void goBar())
  stopSettings = await onOpenSettings(() => void openSettings())
  // Dev-only: `?settings` opens the settings page.
  if (import.meta.env.DEV && new URLSearchParams(location.search).has('settings')) {
    await openSettings()
  }
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  stopSummon?.()
  stopSettings?.()
})
</script>

<template>
  <div class="host" :class="{ web: !inTauri() }">
    <SmartBar
      v-show="mode === 'bar'"
      ref="bar"
      :host-for="hostFor"
      @open="openTool"
      @hide="hide"
      @copied="showToast('Copied')"
    />
    <ToolFrame
      v-if="mode === 'tool' && active"
      :plugin="active"
      :host="hostFor(active)"
      :payload="payload"
      :toast="toast"
      @back="goBar"
      @hide="hide"
    />
    <SettingsView v-if="mode === 'settings'" @back="goBar" />
  </div>
</template>

<style>
.host.web {
  padding-top: var(--space-5);
}
</style>
