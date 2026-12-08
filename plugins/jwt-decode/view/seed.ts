/** Dev-only sample history (`?seed` in the URL). Never imported in production builds. */
import { base64UrlEncode, tokenId } from '../core'
import type { HistoryEntry } from '../history'

const SAMPLE =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyXzhmMmExYyIsIm5hbWUiOiJBZGEgTG92ZWxhY2UiLCJlbWFpbCI6ImFkYUBleGFtcGxlLmNvbSIsImlzcyI6Imh0dHBzOi8vYXV0aC5leGFtcGxlLmNvbSIsImF1ZCI6InRvb2xiZWx0LWRlbW8iLCJyb2xlcyI6WyJhZG1pbiIsImRldiJdLCJpYXQiOjE3NjUxODA4MDAsImV4cCI6MTc2NTE4NDQwMH0.8qwiWsL6jm8kXwkstGk8TGFw_E7P_xHjeQ36Jqgy6uo'

const sig = (seed: string, n: number) => {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
  let h = 7
  let out = ''
  for (let i = 0; out.length < n; i++) {
    h = (h * 31 + seed.charCodeAt(i % seed.length) + i) >>> 0
    out += chars[h % 64]
  }
  return out
}

const make = (alg: string, payload: object, sigLen: number, seed: string) =>
  `${base64UrlEncode(JSON.stringify({ alg, typ: 'JWT' }))}.${base64UrlEncode(JSON.stringify(payload))}.${sig(seed, sigLen)}`

export function seedEntries(now: number): HistoryEntry[] {
  const s = (ms: number) => Math.floor((now + ms) / 1000)
  const MIN = 60_000
  const H = 3_600_000
  const D = 86_400_000
  const rows: Array<{
    token: string
    ago: number
    pinned?: boolean
    title?: string
    notes?: string
  }> = [
    {
      token: SAMPLE,
      ago: 46 * MIN,
      notes:
        'From staging login flow — repro for AUTH-142. Admin role should be stripped on refresh.',
    },
    {
      token: make('HS256', { sub: 'user_41be90', iat: s(-5 * H), exp: s(-2 * H) }, 43, 'a'),
      ago: 3 * H,
    },
    {
      token: make(
        'RS256',
        { client_id: 'ci-deploy-bot', scope: 'deploy:write', iat: s(-9 * D) },
        342,
        'b',
      ),
      ago: 20 * D,
      pinned: true,
      title: 'CI service account',
    },
    {
      token: make(
        'HS256',
        { email: 'admin@staging.example.com', iat: s(-2 * D - H), exp: s(-2 * D) },
        43,
        'c',
      ),
      ago: 1 * D + 2 * H,
    },
    {
      token: make('HS256', { iss: 'https://auth.example.com', aud: 'web' }, 43, 'd'),
      ago: 1 * D + 5 * H,
    },
    {
      token: make('ES256', { sub: 'svc_partner_7c3a', iat: s(-5 * D), exp: s(-4 * D) }, 86, 'e'),
      ago: 4 * D,
    },
  ]
  return rows.map((r) => {
    const t = r.token
    const e: HistoryEntry = {
      id: tokenId(t),
      token: t,
      pinned: !!r.pinned,
      decodedAt: now - r.ago,
      openedAt: now - r.ago,
    }
    if (r.title) e.title = r.title
    if (r.notes) e.notes = r.notes
    return e
  })
}
