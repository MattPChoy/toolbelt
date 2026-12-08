/** JWT decoding and UTF-8 safe base64url helpers (Web-standard APIs only). */

export type JwtSegment = 1 | 2 | 3

export class JwtDecodeError extends Error {
  readonly segment: JwtSegment
  constructor(message: string, segment: JwtSegment) {
    super(message)
    this.name = 'JwtDecodeError'
    this.segment = segment
  }
}

export interface DecodedJwt {
  header: Record<string, unknown>
  payload: Record<string, unknown>
  /** Raw (still encoded) segments. */
  segments: { header: string; payload: string; signature: string }
  alg: string
}

const B64URL_RE = /^[A-Za-z0-9_-]*$/

/** True if `s` only contains base64url characters and has a decodable length. */
export function isBase64Url(s: string): boolean {
  return B64URL_RE.test(s) && s.length % 4 !== 1
}

/** Encode bytes as unpadded base64url. */
export function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Decode base64url into bytes. Throws `Error` if the input isn't valid base64url. */
export function base64UrlDecodeBytes(s: string): Uint8Array {
  if (!isBase64Url(s)) throw new Error('Invalid base64url')
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** UTF-8 string -> unpadded base64url. */
export function base64UrlEncode(text: string): string {
  return base64UrlEncodeBytes(new TextEncoder().encode(text))
}

/** base64url -> UTF-8 string. Throws `Error` on invalid base64url or invalid UTF-8. */
export function base64UrlDecode(s: string): string {
  return new TextDecoder('utf-8', { fatal: true }).decode(base64UrlDecodeBytes(s))
}

function parseSegment(raw: string, segment: 1 | 2, name: string): Record<string, unknown> {
  let text: string
  try {
    text = base64UrlDecode(raw)
  } catch {
    throw new JwtDecodeError(`${name} isn't valid base64url — segment ${segment}`, segment)
  }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new JwtDecodeError(`${name} isn't valid JSON — segment ${segment}`, segment)
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new JwtDecodeError(`${name} isn't a JSON object — segment ${segment}`, segment)
  }
  return value as Record<string, unknown>
}

/** Decode a compact JWT. Does not verify the signature. */
export function decodeJwt(token: string): DecodedJwt {
  const parts = token.trim().split('.')
  if (parts.length !== 3) {
    const seg = Math.min(Math.max(parts.length + 1, 1), 3) as JwtSegment
    throw new JwtDecodeError(`Expected 3 segments, found ${parts.length}`, seg)
  }
  const [h, p, s] = parts as [string, string, string]
  const header = parseSegment(h, 1, 'Header')
  const payload = parseSegment(p, 2, 'Payload')
  if (!isBase64Url(s)) {
    throw new JwtDecodeError("Signature isn't valid base64url — segment 3", 3)
  }
  return {
    header,
    payload,
    segments: { header: h, payload: p, signature: s },
    alg: typeof header.alg === 'string' ? header.alg : '',
  }
}
