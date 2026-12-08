import { definePlugin } from '@toolbelt/api'
import type { Match, PluginManifest, Tone } from '@toolbelt/api'
import manifest from './toolbelt.json'
import {
  JwtDecodeError,
  autoLabel,
  decodeJwt,
  expiryStatus,
  extractTokens,
  identicon,
  relativeTime,
  type ExpiryState,
} from './core'
import { entryInfo, readHistory, sortForRecent } from './history'

const toneFor = (s: ExpiryState): Tone =>
  s === 'valid' ? 'success' : s === 'expired' ? 'danger' : 'neutral'

/** First JWT-looking run after stripping a Bearer/JWT prefix and wrapping quotes. */
function jwtLikeCandidate(input: string): string | null {
  const cleaned = input
    .trim()
    .replace(/^(?:bearer|jwt)\s+/i, '')
    .replace(/^["'`]+/, '')
  if (!cleaned.startsWith('eyJ')) return null
  return (cleaned.split(/\s+/)[0] ?? '').replace(/["'`]+$/, '')
}

export default definePlugin({
  manifest: manifest as PluginManifest,

  detect(input, ctx) {
    const { tokens } = extractTokens(input)
    const matches: Match[] = []
    for (const t of tokens.slice(0, 3)) {
      let decoded
      try {
        decoded = decodeJwt(t.token)
      } catch {
        continue
      }
      const label = autoLabel(decoded.payload, t.token)
      const status = expiryStatus(decoded.payload)
      matches.push({
        score: 0.95 - (t.cleanup ? 0.05 : 0),
        title: t.name ? `Decode ${t.name}` : 'Decode JWT',
        subtitle: `${label.text} · ${decoded.alg || 'no alg'} · ${status.label}`,
        tone: toneFor(status.state),
        badge: 'JWT',
        ...(t.cleanup ? { chips: [t.cleanup] } : {}),
        identicon: identicon(t.token),
        actionLabel: 'Open',
        action: {
          type: 'open',
          payload: { token: t.token, cleanup: t.cleanup, source: ctx.source },
        },
      })
    }
    if (matches.length) return matches

    const candidate = jwtLikeCandidate(input)
    if (!candidate) return null
    let message = "Couldn't decode this token"
    try {
      decodeJwt(candidate)
    } catch (e) {
      if (e instanceof JwtDecodeError || e instanceof Error) message = e.message
    }
    return {
      score: 0.6,
      title: "Can't decode JWT",
      subtitle: message,
      tone: 'danger',
      badge: 'JWT',
      actionLabel: 'Open',
      action: { type: 'open', payload: { token: candidate, cleanup: null, source: ctx.source } },
    }
  },

  async recent(host) {
    const { entries } = await readHistory(host.storage)
    const out: Match[] = []
    for (const e of sortForRecent(entries)) {
      const info = entryInfo(e)
      if (!info) continue
      const status = expiryStatus(info.decoded.payload)
      out.push({
        score: 0.5,
        title: e.title || info.label.text,
        subtitle: `${status.label} · ${relativeTime(e.decodedAt / 1000)}`,
        tone: toneFor(status.state),
        identicon: identicon(e.token),
        actionLabel: 'Open',
        action: { type: 'open', payload: { id: e.id } },
      })
      if (out.length === 4) break
    }
    return out
  },

  view: () => import('./view/JwtView.vue'),
})
