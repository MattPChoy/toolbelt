import { describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import type { HostApi } from '@toolbelt/api'
import JwtView from './view/JwtView.vue'
import { base64UrlEncode, formatLocal, formatLocalIso } from './core'

const SAMPLE =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyXzhmMmExYyIsIm5hbWUiOiJBZGEgTG92ZWxhY2UiLCJlbWFpbCI6ImFkYUBleGFtcGxlLmNvbSIsImlzcyI6Imh0dHBzOi8vYXV0aC5leGFtcGxlLmNvbSIsImF1ZCI6InRvb2xiZWx0LWRlbW8iLCJyb2xlcyI6WyJhZG1pbiIsImRldiJdLCJpYXQiOjE3NjUxODA4MDAsImV4cCI6MTc2NTE4NDQwMH0.8qwiWsL6jm8kXwkstGk8TGFw_E7P_xHjeQ36Jqgy6uo'
const SECRET = 'toolbelt-demo-secret'
const enc = (o: unknown) => base64UrlEncode(JSON.stringify(o))
const mk = (payload: unknown, alg = 'HS256', sig = 'A'.repeat(43)) =>
  `${enc({ alg, typ: 'JWT' })}.${enc(payload)}.${sig}`

function host(): HostApi {
  const d = new Map<string, unknown>()
  return {
    storage: {
      get: async (k: string) => (d.has(k) ? structuredClone(d.get(k)) : undefined),
      set: async (k: string, v: unknown) => void d.set(k, structuredClone(v)),
      delete: async (k: string) => void d.delete(k),
      keys: async () => [...d.keys()],
    },
    clipboard: { readText: async () => '', writeText: async () => {} },
    ui: { toast: async () => {}, back: async () => {}, hide: async () => {} },
  } as never
}
async function mountView(payload: unknown, h = host()) {
  const errors: unknown[] = []
  const w = mount(JwtView, {
    props: { host: h, payload },
    attachTo: document.body,
    global: { config: { errorHandler: (e: unknown) => void errors.push(e) } },
  })
  for (let i = 0; i < 6; i++) {
    await flushPromises()
    await new Promise((r) => setTimeout(r, 10))
  }
  return { w, errors, h }
}
const settle = async () => {
  for (let i = 0; i < 4; i++) {
    await flushPromises()
    await new Promise((r) => setTimeout(r, 10))
  }
}

describe('signature card', () => {
  it('verifies with the right secret', async () => {
    const { w, errors } = await mountView({ token: SAMPLE })
    await w.find('input[aria-label="Shared secret"]').setValue(SECRET)
    await w.find('button.pri').trigger('click')
    await settle()
    expect(w.text()).toContain('Signature verified')
    expect(w.find('.status').text()).toContain('Signature verified')
    expect(w.find('.status').text()).not.toContain('Signature not checked')
    expect(errors).toEqual([])
    w.unmount()
  })
  it('shows the failure reason for a wrong secret', async () => {
    const { w } = await mountView({ token: SAMPLE })
    await w.find('input[aria-label="Shared secret"]').setValue('nope')
    await w.find('button.pri').trigger('click')
    await settle()
    expect(w.text()).not.toContain('Signature verified')
    expect(w.find('.vres.p-r').exists()).toBe(true)
    w.unmount()
  })
  it('never verifies alg none', async () => {
    const { w } = await mountView({ token: mk({ sub: 'x' }, 'none', '') })
    expect(w.text()).toContain('Unsigned token')
    expect(w.text()).not.toContain('Signature verified')
    expect(w.find('button.pri').exists()).toBe(false)
    w.unmount()
  })
  it('clears the key when switching tokens', async () => {
    const { w, h } = await mountView({ token: SAMPLE })
    const other = mk({ sub: 'other' })
    // add a second entry via the store then select it from the sidebar
    await h.storage.set('history', [
      ...((await h.storage.get('history')) as unknown[]),
      { id: 'zz', token: other, pinned: false, decodedAt: Date.now(), openedAt: Date.now() - 1000 },
    ])
    w.unmount()
    const m2 = await mountView({ token: SAMPLE }, h)
    await m2.w.find('input[aria-label="Shared secret"]').setValue(SECRET)
    const rows = m2.w.findAll('.row')
    expect(rows.length).toBeGreaterThan(1)
    await rows.find((r) => !r.classes().includes('sel'))!.trigger('click')
    await settle()
    expect((m2.w.find('input[aria-label="Shared secret"]').element as HTMLInputElement).value).toBe(
      '',
    )
    m2.w.unmount()
  })
})

describe('status row', () => {
  it('shows quiet "Signature not checked" for an unverified signed token', async () => {
    const { w } = await mountView({ token: SAMPLE })
    const status = w.find('.status')
    expect(status.text()).toContain('Signature not checked')
    expect(status.text()).not.toContain('Signature verified')
    expect(status.text()).not.toContain('saved to history')
    expect(status.text()).toMatch(/Signature not checked · Decoded /)
    expect(status.findAll('.pill')).toHaveLength(1)
    expect(status.find('.p-a').exists()).toBe(false)
    w.unmount()
  })
  it('shows neither signature text for alg none', async () => {
    const { w } = await mountView({ token: mk({ sub: 'x' }, 'none', '') })
    const status = w.find('.status')
    expect(status.text()).not.toContain('Signature')
    expect(status.text()).toContain('Decoded')
    expect(status.text()).not.toContain('·')
    w.unmount()
  })
})

describe('robustness', () => {
  const cases: [string, unknown][] = [
    ['exp in ms', { sub: 'a', exp: 1765184400000 }],
    ['exp as string', { sub: 'a', exp: '1765184400', iat: 'x', nbf: null }],
    ['huge exp', { sub: 'a', exp: 1e15, iat: 1e15 }],
    ['array payload', [1, 2, 3]],
    ['string payload', 'hello'],
    ['null payload', null],
  ]
  for (const [name, payload] of cases) {
    it(`renders with ${name}`, async () => {
      const { w, errors } = await mountView({ token: mk(payload) })
      expect(errors).toEqual([])
      expect(w.find('.jv').exists()).toBe(true)
      expect(w.find('.main').text().length).toBeGreaterThan(0)
      w.unmount()
    })
  }
})

describe('keyboard', () => {
  it('Ctrl+K opens actions; Esc closes without reaching document', async () => {
    const { w } = await mountView({ token: SAMPLE })
    const spy = vi.fn()
    document.addEventListener('keydown', spy)
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }),
    )
    await settle()
    expect(w.find('.pop').exists()).toBe(true)
    spy.mockClear()
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    )
    await settle()
    expect(w.find('.pop').exists()).toBe(false)
    expect(spy).not.toHaveBeenCalled()
    document.removeEventListener('keydown', spy)
    w.unmount()
  })
  it('Ctrl+N shows the empty state', async () => {
    const { w } = await mountView({ token: SAMPLE })
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'n', ctrlKey: true, bubbles: true, cancelable: true }),
    )
    await settle()
    expect(w.text()).toContain('Paste a token to decode')
    w.unmount()
  })
})

describe('ISO date pills', () => {
  const payload = { sub: 'u', exp: 1796770805, iat: 1796767205, count: 1796770805 }
  const payloadCard = (w: Awaited<ReturnType<typeof mountView>>['w']) => w.findAll('.jc')[1]!

  it('renders the ISO date next to exp', async () => {
    const { w } = await mountView({ token: mk(payload) })
    const pills = payloadCard(w).findAll('.dp')
    expect(pills.map((p) => p.text())).toEqual([
      formatLocalIso(1796770805),
      formatLocalIso(1796767205),
    ])
    expect(pills[0]!.attributes('title')).toContain(formatLocal(1796770805))
    expect(pills[0]!.attributes('title')).toContain('Tue 8 Dec 2026, 23:00 UTC')
    expect(payloadCard(w).find('pre').text()).toContain(
      `"exp": 1796770805,${formatLocalIso(1796770805)}`,
    )
    w.unmount()
  })
  it('adds no pill on non-date keys or the header card', async () => {
    const { w } = await mountView({
      token: mk({ sub: 'u', count: 1796770805, nested: { exp: 1796770805 } }),
    })
    expect(w.findAll('.dp')).toHaveLength(0)
    w.unmount()
  })
  it('copy writes the exact JSON without pill text', async () => {
    const h = host()
    const write = vi.fn(async () => {})
    h.clipboard.writeText = write
    const { w } = await mountView({ token: mk(payload) }, h)
    await payloadCard(w).find('button[aria-label="Copy payload"]').trigger('click')
    await settle()
    expect(write).toHaveBeenCalledWith(JSON.stringify(payload, null, 2))
    expect(write.mock.calls[0]).not.toContain('2026-12-08')
    w.unmount()
  })
  it('converts millisecond values', async () => {
    const { w } = await mountView({ token: mk({ exp: 1796770805000 }) })
    expect(payloadCard(w).find('.dp').text()).toBe(formatLocalIso(1796770805))
    w.unmount()
  })
  it('shows no pill for absurd values', async () => {
    const { w } = await mountView({ token: mk({ exp: 1e20 }) })
    expect(w.findAll('.dp')).toHaveLength(0)
    w.unmount()
  })
})
