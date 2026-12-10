import { describe, expect, it } from 'vitest'
import { describeTimes, expiryStatus, formatLocal, formatLocalIso, formatUtc } from './claims'

const DEC = 1765180800 // Mon 8 Dec 2025, 08:00 UTC
const LATE = 1765227600 // Mon 8 Dec 2025, 21:00 UTC
const JUL = 1752000000 // Tue 8 Jul 2025, 18:40 UTC

describe('formatLocal', () => {
  it('formats UTC', () => {
    expect(formatLocal(DEC, 'UTC')).toBe('Mon 8 Dec 2025, 08:00 UTC')
    expect(formatLocalIso(DEC, 'UTC')).toBe('2025-12-08T08:00:00Z')
  })
  it('formats a zone without DST', () => {
    expect(formatLocal(DEC, 'Australia/Brisbane')).toBe('Mon 8 Dec 2025, 18:00 UTC+10')
    expect(formatLocalIso(DEC, 'Australia/Brisbane')).toBe('2025-12-08T18:00:00+10:00')
  })
  it('follows daylight saving', () => {
    expect(formatLocal(DEC, 'America/New_York')).toBe('Mon 8 Dec 2025, 03:00 UTC-5')
    expect(formatLocal(JUL, 'America/New_York')).toBe('Tue 8 Jul 2025, 14:40 UTC-4')
    expect(formatLocalIso(JUL, 'America/New_York')).toBe('2025-07-08T14:40:00-04:00')
  })
  it('handles half-hour offsets', () => {
    expect(formatLocal(DEC, 'Asia/Kolkata')).toBe('Mon 8 Dec 2025, 13:30 UTC+5:30')
    expect(formatLocalIso(DEC, 'Asia/Kolkata')).toBe('2025-12-08T13:30:00+05:30')
  })
  it('moves the weekday and date across midnight', () => {
    expect(formatUtc(LATE)).toBe('Mon 8 Dec 2025, 21:00 UTC')
    expect(formatLocal(LATE, 'Australia/Brisbane')).toBe('Tue 9 Dec 2025, 07:00 UTC+10')
    expect(formatLocalIso(LATE, 'Australia/Brisbane')).toBe('2025-12-09T07:00:00+10:00')
  })
  it('falls back to the system zone for an invalid zone', () => {
    expect(formatLocal(DEC, 'Not/AZone')).toBe(formatLocal(DEC))
    expect(formatLocalIso(DEC, 'Not/AZone')).toBe(formatLocalIso(DEC))
  })
  it('does not throw on bad numbers', () => {
    expect(formatLocal(Number.NaN)).toBe('Invalid date')
    expect(formatLocalIso(Number.POSITIVE_INFINITY)).toBe('Invalid date')
    expect(formatLocal(1e15)).toBe('Invalid date')
  })
})

describe('claim times in a zone', () => {
  it('describeTimes uses the zone', () => {
    const t = describeTimes({ iat: DEC }, DEC * 1000, 'Australia/Brisbane')
    expect(t.iat?.human).toBe('Mon 8 Dec 2025, 18:00 UTC+10')
    expect(t.iat?.iso).toBe('2025-12-08T18:00:00+10:00')
  })
  it('expiryStatus uses the zone', () => {
    const p = { nbf: DEC + 3600, exp: DEC + 7200 }
    expect(expiryStatus(p, DEC * 1000, 'Asia/Kolkata').label).toBe(
      'not valid until Mon 8 Dec 2025, 14:30 UTC+5:30',
    )
  })
})
