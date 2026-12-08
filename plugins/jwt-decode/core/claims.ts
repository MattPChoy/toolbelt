/** Time-claim helpers (iat / nbf / exp). All times are UTC. */

export type TimeClaim = 'iat' | 'nbf' | 'exp'

export interface TimeInfo {
  raw: number
  iso: string
  /** e.g. `Mon 8 Dec 2025, 08:00 UTC` */
  human: string
  /** e.g. `in 14 min`, `46 min ago`, `3 days ago` */
  relative: string
}

export type TimeDescription = Partial<Record<TimeClaim, TimeInfo>>

export type ExpiryState = 'valid' | 'expired' | 'no-exp' | 'not-yet-valid'
export interface ExpiryStatus {
  state: ExpiryState
  label: string
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const pad = (n: number) => String(n).padStart(2, '0')

/** Format epoch seconds as `Mon 8 Dec 2025, 08:00 UTC`. */
export function formatUtc(seconds: number): string {
  const d = new Date(seconds * 1000)
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`
}

const MAX_SECONDS = 253402300799 // 9999-12-31T23:59:59Z

/**
 * Read a NumericDate claim as epoch seconds. Values above 1e12 are treated as
 * milliseconds (a common issuer mistake). Returns undefined for anything that
 * isn't a plausible date.
 */
export function toEpochSeconds(v: unknown): number | undefined {
  if (typeof v !== 'number' || !Number.isFinite(v)) return undefined
  const sec = Math.floor(Math.abs(v) > 1e12 ? v / 1000 : v)
  return sec < 0 || sec > MAX_SECONDS ? undefined : sec
}

/** Compact duration: `<1m`, `14m`, `2h`, `2d`. */
export function compactDuration(ms: number): string {
  const s = Math.floor(Math.abs(ms) / 1000)
  if (s < 60) return '<1m'
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h`
  return `${Math.floor(h / 24)}d`
}

/** Relative text: `in 14 min`, `46 min ago`, `2 h ago`, `3 days ago`. */
export function relativeTime(seconds: number, now: number = Date.now()): string {
  const diff = seconds * 1000 - now
  const s = Math.floor(Math.abs(diff) / 1000)
  if (s < 60) return 'just now'
  const m = Math.floor(s / 60)
  let text: string
  if (m < 60) text = `${m} min`
  else if (m < 60 * 24) text = `${Math.floor(m / 60)} h`
  else {
    const d = Math.floor(m / 60 / 24)
    text = `${d} ${d === 1 ? 'day' : 'days'}`
  }
  return diff > 0 ? `in ${text}` : `${text} ago`
}

/** Describe iat/nbf/exp claims present in the payload. */
export function describeTimes(
  payload: Record<string, unknown>,
  now: number = Date.now(),
): TimeDescription {
  const out: TimeDescription = {}
  for (const key of ['iat', 'nbf', 'exp'] as const) {
    const raw = payload[key]
    const v = toEpochSeconds(raw)
    if (v === undefined || typeof raw !== 'number') continue
    out[key] = {
      raw,
      iso: new Date(v * 1000).toISOString(),
      human: formatUtc(v),
      relative: relativeTime(v, now),
    }
  }
  return out
}

/** Summarise validity based on nbf / exp. */
export function expiryStatus(
  payload: Record<string, unknown>,
  now: number = Date.now(),
): ExpiryStatus {
  const nbf = toEpochSeconds(payload.nbf)
  const exp = toEpochSeconds(payload.exp)
  if (nbf !== undefined && nbf * 1000 > now) {
    return { state: 'not-yet-valid', label: `not valid until ${formatUtc(nbf)}` }
  }
  if (exp === undefined) return { state: 'no-exp', label: 'no expiry' }
  const diff = exp * 1000 - now
  if (diff > 0) return { state: 'valid', label: `expires in ${compactDuration(diff)}` }
  const d = compactDuration(diff)
  return { state: 'expired', label: d === '<1m' ? 'expired just now' : `expired ${d} ago` }
}
