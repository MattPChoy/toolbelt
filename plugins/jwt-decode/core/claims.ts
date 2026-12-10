/**
 * Time-claim helpers (iat / nbf / exp). Display times use the local time zone
 * (or an explicit IANA zone); UTC is still available through `formatUtc`.
 */

export type TimeClaim = 'iat' | 'nbf' | 'exp'

export interface TimeInfo {
  raw: number
  /** Local ISO 8601 with offset, e.g. `2025-12-08T18:00:00+10:00` */
  iso: string
  /** e.g. `Mon 8 Dec 2025, 18:00 UTC+10` */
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

interface ZonedParts {
  weekday: string
  month: number
  year: number
  day: number
  hour: number
  minute: number
  second: number
  offsetMin: number
}

function makeFormatter(timeZone?: string): Intl.DateTimeFormat {
  const opts: Intl.DateTimeFormatOptions = {
    weekday: 'short',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    hourCycle: 'h23',
  }
  try {
    return new Intl.DateTimeFormat('en-US', { ...opts, timeZone })
  } catch {
    return new Intl.DateTimeFormat('en-US', opts)
  }
}

function zonedParts(seconds: number, timeZone?: string): ZonedParts | undefined {
  if (!Number.isFinite(seconds) || Math.abs(seconds) > MAX_SECONDS) return undefined
  const sec = Math.floor(seconds)
  const get: Record<string, string> = {}
  for (const p of makeFormatter(timeZone).formatToParts(new Date(sec * 1000))) get[p.type] = p.value
  const year = Number(get.year)
  const month = Number(get.month)
  const day = Number(get.day)
  const hour = Number(get.hour)
  const minute = Number(get.minute)
  const second = Number(get.second)
  const offsetMin = Math.round(
    (Date.UTC(year, month - 1, day, hour, minute, second) - sec * 1000) / 60000,
  )
  return { weekday: get.weekday ?? '', month, year, day, hour, minute, second, offsetMin }
}

/** `UTC`, `UTC+10`, `UTC-5`, `UTC+5:30`. */
function offsetLabel(min: number): string {
  if (min === 0) return 'UTC'
  const a = Math.abs(min)
  const m = a % 60
  return `UTC${min < 0 ? '-' : '+'}${Math.floor(a / 60)}${m ? `:${pad(m)}` : ''}`
}

/**
 * Format epoch seconds in a time zone as `Mon 8 Dec 2025, 18:00 UTC+10`.
 * `timeZone` is an IANA name; omitted or invalid falls back to the system zone.
 */
export function formatLocal(seconds: number, timeZone?: string): string {
  const z = zonedParts(seconds, timeZone)
  if (!z) return 'Invalid date'
  return `${z.weekday} ${z.day} ${MONTHS[z.month - 1]} ${z.year}, ${pad(z.hour)}:${pad(z.minute)} ${offsetLabel(z.offsetMin)}`
}

/** Format epoch seconds as ISO 8601 with offset: `2025-12-08T18:00:00+10:00` (`Z` for UTC). */
export function formatLocalIso(seconds: number, timeZone?: string): string {
  const z = zonedParts(seconds, timeZone)
  if (!z) return 'Invalid date'
  const a = Math.abs(z.offsetMin)
  const off =
    z.offsetMin === 0
      ? 'Z'
      : `${z.offsetMin < 0 ? '-' : '+'}${pad(Math.floor(a / 60))}:${pad(a % 60)}`
  return `${String(z.year).padStart(4, '0')}-${pad(z.month)}-${pad(z.day)}T${pad(z.hour)}:${pad(z.minute)}:${pad(z.second)}${off}`
}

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
  timeZone?: string,
): TimeDescription {
  const out: TimeDescription = {}
  for (const key of ['iat', 'nbf', 'exp'] as const) {
    const raw = payload[key]
    const v = toEpochSeconds(raw)
    if (v === undefined || typeof raw !== 'number') continue
    out[key] = {
      raw,
      iso: formatLocalIso(v, timeZone),
      human: formatLocal(v, timeZone),
      relative: relativeTime(v, now),
    }
  }
  return out
}

/** Summarise validity based on nbf / exp. */
export function expiryStatus(
  payload: Record<string, unknown>,
  now: number = Date.now(),
  timeZone?: string,
): ExpiryStatus {
  const nbf = toEpochSeconds(payload.nbf)
  const exp = toEpochSeconds(payload.exp)
  if (nbf !== undefined && nbf * 1000 > now) {
    return { state: 'not-yet-valid', label: `not valid until ${formatLocal(nbf, timeZone)}` }
  }
  if (exp === undefined) return { state: 'no-exp', label: 'no expiry' }
  const diff = exp * 1000 - now
  if (diff > 0) return { state: 'valid', label: `expires in ${compactDuration(diff)}` }
  const d = compactDuration(diff)
  return { state: 'expired', label: d === '<1m' ? 'expired just now' : `expired ${d} ago` }
}
