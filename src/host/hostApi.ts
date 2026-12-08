import type { HostApi, Permission, PluginManifest } from '@toolbelt/api'

export interface HostHooks {
  toast(message: string): void | Promise<void>
  back(): void | Promise<void>
  hide(): void | Promise<void>
}

export const inTauri = (): boolean =>
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

export async function readClipboardText(): Promise<string> {
  if (inTauri()) {
    const { readText } = await import('@tauri-apps/plugin-clipboard-manager')
    return (await readText()) ?? ''
  }
  return (await navigator.clipboard.readText()) ?? ''
}

export async function writeClipboardText(text: string): Promise<void> {
  if (inTauri()) {
    const { writeText } = await import('@tauri-apps/plugin-clipboard-manager')
    await writeText(text)
    return
  }
  await navigator.clipboard.writeText(text)
}

interface KV {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<void>
  keys(): Promise<string[]>
}

function localKV(id: string): KV {
  const prefix = `toolbelt:${id}:`
  return {
    async get(key) {
      const raw = localStorage.getItem(prefix + key)
      return raw === null ? undefined : JSON.parse(raw)
    },
    async set(key, value) {
      localStorage.setItem(prefix + key, JSON.stringify(value))
    },
    async delete(key) {
      localStorage.removeItem(prefix + key)
    },
    async keys() {
      const out: string[] = []
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)
        if (k && k.startsWith(prefix)) out.push(k.slice(prefix.length))
      }
      return out
    },
  }
}

function tauriKV(id: string): KV {
  const storeP = import('@tauri-apps/plugin-store').then(({ load }) =>
    load(`plugins/${id}.json`, { autoSave: 100, defaults: {} }),
  )
  return {
    async get(key) {
      return (await storeP).get(key)
    },
    async set(key, value) {
      await (await storeP).set(key, value)
    },
    async delete(key) {
      await (await storeP).delete(key)
    },
    async keys() {
      return (await storeP).keys()
    },
  }
}

export function createHostApi(manifest: PluginManifest, hooks: HostHooks): HostApi {
  const id = manifest.id
  const granted = new Set<Permission>(manifest.permissions ?? [])
  const deny = (perm: Permission) =>
    new Error(`Plugin "${id}" lacks the "${perm}" permission (declare it in toolbelt.json)`)

  let kv: KV | undefined
  const store = (): KV => (kv ??= inTauri() ? tauriKV(id) : localKV(id))

  const needStorage = async <T>(fn: (s: KV) => Promise<T>): Promise<T> => {
    if (!granted.has('storage')) throw deny('storage')
    return fn(store())
  }
  const needClipboard = async <T>(fn: () => Promise<T>): Promise<T> => {
    if (!granted.has('clipboard')) throw deny('clipboard')
    return fn()
  }

  return {
    pluginId: id,
    storage: {
      get: <T = unknown>(key: string) => needStorage((s) => s.get(key) as Promise<T | undefined>),
      set: (key, value) => needStorage((s) => s.set(key, value)),
      delete: (key) => needStorage((s) => s.delete(key)),
      keys: () => needStorage((s) => s.keys()),
    },
    clipboard: {
      readText: () => needClipboard(readClipboardText),
      writeText: (text) => needClipboard(() => writeClipboardText(text)),
    },
    ui: {
      toast: async (m) => void (await hooks.toast(m)),
      back: async () => void (await hooks.back()),
      hide: async () => void (await hooks.hide()),
    },
  }
}
