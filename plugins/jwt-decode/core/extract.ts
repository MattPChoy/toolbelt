/** Find JWT-shaped tokens in messy pasted text and describe how they were cleaned up. */
import { base64UrlDecode, isBase64Url } from './decode'

export interface ExtractedToken {
  token: string
  /** Where the token was found, e.g. JSON key `access_token`, when known. */
  name?: string
  /** Cleanup label for this token alone. */
  cleanup: string | null
}

export interface ExtractResult {
  tokens: ExtractedToken[]
  /** Chip label for the UI. For several tokens: `Found N tokens`. `null` for a bare clean token. */
  cleanup: string | null
}

const RUN = /[A-Za-z0-9_.-]+/y

/** True if `t` is a structurally valid JWT (eyJ header with alg, JSON payload, base64url/empty signature). */
export function isJwtShaped(t: string): boolean {
  const [h, p, s] = t.split('.') as [string, string?, string?]
  if (t.split('.').length !== 3 || !h.startsWith('eyJ') || !p) return false
  if (!isBase64Url(s ?? '')) return false
  try {
    const hdr = JSON.parse(base64UrlDecode(h))
    if (hdr === null || typeof hdr !== 'object' || typeof hdr.alg !== 'string') return false
    JSON.parse(base64UrlDecode(p))
    return true
  } catch {
    return false
  }
}

/** Signature length range for algs where we know it; used to decide if a token looks truncated. */
function sigRange(token: string): [number, number] {
  let alg = ''
  try {
    alg = JSON.parse(base64UrlDecode(token.split('.')[0]!)).alg
  } catch {
    /* ignore */
  }
  if (alg === 'none') return [0, 0]
  const exact: Record<string, number> = {
    HS256: 43,
    HS384: 64,
    HS512: 86,
    ES256: 86,
    ES384: 128,
    ES512: 176,
  }
  if (alg in exact) return [exact[alg]!, exact[alg]!]
  if (/^(RS|PS)\d+$/.test(alg)) return [342, 1366]
  return [0, Infinity]
}

function isComplete(token: string): boolean {
  if (!isJwtShaped(token)) return false
  const len = token.split('.')[2]!.length
  return len >= sigRange(token)[0]
}

function runAt(raw: string, pos: number): string | null {
  RUN.lastIndex = pos
  const m = RUN.exec(raw)
  return m ? m[0] : null
}

/** Starting at `start`, read a token; join whitespace-split pieces only if the result validates. */
function readToken(
  raw: string,
  start: number,
): { token: string; end: number; joined: boolean } | null {
  const first = runAt(raw, start)
  if (!first) return null
  let tok: string = first
  let end = start + tok.length
  let best = isJwtShaped(tok) ? { token: tok, end, joined: false } : null
  if (best && isComplete(tok)) return best
  if (!best && !tok.includes('.')) {
    // Segments on separate lines with the dots lost: header / payload / signature.
    const runs: string[] = [tok]
    let e = end
    while (runs.length < 3) {
      const ws = /^\s+/.exec(raw.slice(e))
      const next = ws ? runAt(raw, e + ws[0].length) : null
      if (!next || next.includes('.')) break
      runs.push(next)
      e += ws![0].length + next.length
    }
    for (let n = runs.length; n >= 2; n--) {
      const cand: string = runs.slice(0, n).join('.') + (n === 2 ? '.' : '')
      if (isJwtShaped(cand) && (n === 2 || isComplete(cand))) {
        const used = runs.slice(0, n)
        let endPos = start
        for (const r of used) endPos = raw.indexOf(r, endPos) + r.length
        return { token: cand, end: endPos, joined: true }
      }
    }
  }
  while (true) {
    const ws = /^\s+/.exec(raw.slice(end))
    if (!ws) break
    const next = runAt(raw, end + ws[0].length)
    if (!next || (best && next.startsWith('eyJ'))) break
    const cand = tok + next
    if (cand.split('.').length > 3) break
    const parts = cand.split('.') as string[]
    if (parts.length === 3 && isJwtShaped(cand)) {
      const [, hi] = sigRange(cand)
      if (parts[2]!.length > hi) break
    }
    tok = cand
    end = end + ws[0].length + next.length
    if (isJwtShaped(tok)) {
      best = { token: tok, end, joined: true }
      if (isComplete(tok)) break
    }
  }
  return best
}

function classify(
  raw: string,
  start: number,
  end: number,
  joined: boolean,
): { cleanup: string | null; name?: string } {
  if (joined) return { cleanup: 'Removed whitespace' }
  const before = raw.slice(Math.max(0, start - 300), start)
  const after = raw.slice(end, end + 3)
  if (/(^|[\s;&|])curl\b/i.test(raw)) return { cleanup: 'Found token in curl command' }
  if (/authorization["']?\s*:\s*["']?(?:(?:bearer|jwt)\s+)?["']?$/i.test(before)) {
    return { cleanup: 'Extracted from header' }
  }
  const json = /["']([\w.-]+)["']\s*:\s*["']$/.exec(before)
  if (json) return { cleanup: `Found ${json[1]} in JSON`, name: json[1] }
  const cookie = /(?:^|[\s;?&])([\w.-]+)=["']?$/.exec(before)
  if (cookie) return { cleanup: `Found ${cookie[1]} in cookie`, name: cookie[1] }
  if (/\bbearer\s+$/i.test(before)) return { cleanup: 'Removed "Bearer " prefix' }
  if (/\bjwt\s+$/i.test(before)) return { cleanup: 'Removed "JWT " prefix' }
  const q = before.slice(-1)
  if ((q === '"' || q === "'" || q === '`') && after.startsWith(q))
    return { cleanup: 'Removed quotes' }
  return { cleanup: null }
}

/** Extract all distinct JWTs from `raw`, in order of appearance. */
export function extractTokens(raw: string): ExtractResult {
  const tokens: ExtractedToken[] = []
  const seen = new Set<string>()
  const startRe = /(?<![A-Za-z0-9_-])eyJ/g
  let m: RegExpExecArray | null
  while ((m = startRe.exec(raw))) {
    const r = readToken(raw, m.index)
    if (!r) continue
    startRe.lastIndex = r.end
    if (seen.has(r.token)) continue
    seen.add(r.token)
    const c = classify(raw, m.index, r.end, r.joined)
    tokens.push({ token: r.token, cleanup: c.cleanup, ...(c.name ? { name: c.name } : {}) })
  }
  const cleanup =
    tokens.length === 0
      ? null
      : tokens.length === 1
        ? tokens[0]!.cleanup
        : `Found ${tokens.length} tokens`
  return { tokens, cleanup }
}
