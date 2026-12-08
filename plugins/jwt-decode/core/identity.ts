/** Auto-labels, fingerprints, identicons and stable ids for tokens. */

export type LabelSource =
  'email' | 'preferred_username' | 'sub' | 'client_id' | 'azp' | 'fingerprint'

export interface AutoLabel {
  text: string
  mono: boolean
  source: LabelSource
}

/** Last 6 chars of the signature segment (or of the whole token if the signature is empty). */
export function fingerprint(token: string): string {
  const t = token.trim()
  const sig = t.split('.')[2] ?? ''
  return (sig || t).slice(-6)
}

/** Label chain: email -> preferred_username -> sub -> client_id -> azp -> `Token …<fingerprint>`. */
export function autoLabel(payload: Record<string, unknown>, token: string): AutoLabel {
  const chain: [Exclude<LabelSource, 'fingerprint'>, boolean][] = [
    ['email', false],
    ['preferred_username', false],
    ['sub', true],
    ['client_id', true],
    ['azp', true],
  ]
  for (const [key, mono] of chain) {
    const v = payload[key]
    if (typeof v === 'string' && v.trim()) return { text: v, mono, source: key }
  }
  return { text: `Token …${fingerprint(token)}`, mono: true, source: 'fingerprint' }
}

function fnv1a32(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/**
 * 3x3 identicon: 9 cells (row-major), each a colour index 0..5 or -1 for empty.
 * Deterministic: seeded by FNV-1a of the token, expanded with xorshift32.
 */
export function identicon(token: string): number[] {
  let x = fnv1a32(token.trim()) || 0x9e3779b9
  const cells: number[] = []
  for (let i = 0; i < 9; i++) {
    x ^= x << 13
    x >>>= 0
    x ^= x >>> 17
    x ^= x << 5
    x >>>= 0
    const r = x % 7
    cells.push(r === 6 ? -1 : r)
  }
  return cells
}

/**
 * Stable synchronous id for dedupe: 64-bit FNV-1a of the trimmed token, as 16 hex chars.
 * Not cryptographic; collisions are acceptable for history dedupe.
 */
export function tokenId(token: string): string {
  const MASK = (1n << 64n) - 1n
  let h = 0xcbf29ce484222325n
  const bytes = new TextEncoder().encode(token.trim())
  for (const b of bytes) {
    h ^= BigInt(b)
    h = (h * 0x100000001b3n) & MASK
  }
  return h.toString(16).padStart(16, '0')
}
