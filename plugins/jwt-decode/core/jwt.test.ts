import { describe, expect, it } from 'vitest'
import {
  JwtDecodeError,
  autoLabel,
  base64UrlDecode,
  base64UrlEncode,
  decodeJwt,
  describeTimes,
  expiryStatus,
  extractTokens,
  formatLocal,
  fingerprint,
  identicon,
  keyKindFor,
  tokenId,
  verifySignature,
} from './index'

const SAMPLE =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyXzhmMmExYyIsIm5hbWUiOiJBZGEgTG92ZWxhY2UiLCJlbWFpbCI6ImFkYUBleGFtcGxlLmNvbSIsImlzcyI6Imh0dHBzOi8vYXV0aC5leGFtcGxlLmNvbSIsImF1ZCI6InRvb2xiZWx0LWRlbW8iLCJyb2xlcyI6WyJhZG1pbiIsImRldiJdLCJpYXQiOjE3NjUxODA4MDAsImV4cCI6MTc2NTE4NDQwMH0.8qwiWsL6jm8kXwkstGk8TGFw_E7P_xHjeQ36Jqgy6uo'
const SECRET = 'toolbelt-demo-secret'
const NOW = 1765183560000

const SIG43 = 'A'.repeat(43)
const makeToken = (payload: object, alg = 'HS256', sig = SIG43) =>
  `${base64UrlEncode(JSON.stringify({ alg, typ: 'JWT' }))}.${base64UrlEncode(JSON.stringify(payload))}.${sig}`
const OTHER = makeToken({ sub: 'someone', email: 'x@y.z' })

describe('decode', () => {
  it('decodes the sample', () => {
    const d = decodeJwt(SAMPLE)
    expect(d.alg).toBe('HS256')
    expect(d.payload.sub).toBe('user_8f2a1c')
    expect(d.payload.email).toBe('ada@example.com')
    expect(d.payload.iat).toBe(1765180800)
    expect(d.payload.exp).toBe(1765184400)
    expect(d.segments.signature).toBe('8qwiWs' + SAMPLE.split('.')[2]!.slice(6))
  })
  it('reports segment errors', () => {
    const bad = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2Vy!!2ExYyIsIm5hbWUiOiJBZGEifQ.sig'
    try {
      decodeJwt(bad)
      expect.unreachable()
    } catch (e) {
      expect(e).toBeInstanceOf(JwtDecodeError)
      expect((e as JwtDecodeError).segment).toBe(2)
      expect((e as Error).message).toBe("Payload isn't valid base64url — segment 2")
    }
    const hdr = `${base64UrlEncode('not json')}.${base64UrlEncode('{}')}.x`
    expect(() => decodeJwt(hdr)).toThrow("Header isn't valid JSON — segment 1")
    expect(() => decodeJwt('a.b')).toThrow('Expected 3 segments, found 2')
  })
  it('base64url is UTF-8 safe', () => {
    const s = 'héllo ✓ 日本語 🚀'
    expect(base64UrlDecode(base64UrlEncode(s))).toBe(s)
    expect(base64UrlEncode('??>>')).not.toMatch(/[+/=]/)
  })
})

describe('claims', () => {
  it('describes times', () => {
    const t = describeTimes(decodeJwt(SAMPLE).payload, NOW)
    expect(t.iat?.human).toBe(formatLocal(1765180800))
    expect(describeTimes(decodeJwt(SAMPLE).payload, NOW, 'UTC').iat?.human).toBe(
      'Mon 8 Dec 2025, 08:00 UTC',
    )
    expect(t.iat?.relative).toBe('46 min ago')
    expect(t.exp?.relative).toBe('in 14 min')
    expect(t.nbf).toBeUndefined()
  })
  it('expiry status', () => {
    const p = decodeJwt(SAMPLE).payload
    expect(expiryStatus(p, NOW)).toEqual({ state: 'valid', label: 'expires in 14m' })
    expect(expiryStatus(p, NOW + 3 * 3600_000)).toEqual({
      state: 'expired',
      label: 'expired 2h ago',
    })
    expect(expiryStatus(p, NOW + 2 * 86400_000 + 3600_000)).toEqual({
      state: 'expired',
      label: 'expired 2d ago',
    })
    expect(expiryStatus({}, NOW).state).toBe('no-exp')
    expect(expiryStatus({ nbf: 1765184400, exp: 1765190000 }, NOW, 'UTC').label).toBe(
      'not valid until Mon 8 Dec 2025, 09:00 UTC',
    )
    expect(describeTimes({ iat: 1765180800 }, NOW + 3 * 86400_000).iat?.relative).toBe('3 days ago')
  })
})

describe('extract', () => {
  const one = (raw: string) => {
    const r = extractTokens(raw)
    expect(r.tokens.map((t) => t.token)).toEqual([SAMPLE])
    return r
  }
  it('bare token', () => expect(one(SAMPLE).cleanup).toBeNull())
  it('bare token with surrounding newline', () => expect(one(`\n ${SAMPLE}\n`).cleanup).toBeNull())
  it('Bearer', () => expect(one(`Bearer ${SAMPLE}`).cleanup).toBe('Removed "Bearer " prefix'))
  it('JWT prefix', () => {
    expect(one(`JWT ${SAMPLE}`).cleanup).toBe('Removed "JWT " prefix')
    expect(one(`jwt ${SAMPLE}`).cleanup).toBe('Removed "JWT " prefix')
  })
  it('Authorization header', () => {
    expect(one(`Authorization: Bearer ${SAMPLE}`).cleanup).toBe('Extracted from header')
    expect(one(`authorization: bearer ${SAMPLE}`).cleanup).toBe('Extracted from header')
  })
  it('quotes', () => {
    expect(one(`"${SAMPLE}"`).cleanup).toBe('Removed quotes')
    expect(one(`'${SAMPLE}'`).cleanup).toBe('Removed quotes')
    expect(one(`"${SAMPLE}",`).cleanup).toBe('Removed quotes')
  })
  it('curl', () => {
    const r = one(`curl https://api.example.com -H 'Authorization: Bearer ${SAMPLE}'`)
    expect(r.cleanup).toBe('Found token in curl command')
    expect(one(`curl -H 'Authorization: Bearer ${SAMPLE}' https://api.example.com`).cleanup).toBe(
      'Found token in curl command',
    )
  })
  it('JSON', () => {
    const r = one(`{"access_token":"${SAMPLE}","token_type":"Bearer","expires_in":3600}`)
    expect(r.cleanup).toBe('Found access_token in JSON')
    expect(r.tokens[0]!.name).toBe('access_token')
    expect(one(`{ "id_token": "${SAMPLE}" }`).cleanup).toBe('Found id_token in JSON')
  })
  it('cookie', () => {
    expect(one(`token=${SAMPLE}; Path=/`).cleanup).toBe('Found token in cookie')
  })
  it('whitespace', () => {
    const [h, p, s] = SAMPLE.split('.')
    expect(one(`${h}\n${p}\n${s}`).cleanup).toBe('Removed whitespace')
    expect(one(`${h} ${p} ${s}`).cleanup).toBe('Removed whitespace')
    expect(one(`${h}.\n${p}.\n${s}`).cleanup).toBe('Removed whitespace')
    expect(one(`${h}\n.${p}\n.${s}`).cleanup).toBe('Removed whitespace')
    expect(
      one(`${SAMPLE.slice(0, 20)} ${SAMPLE.slice(20, 150)}\n${SAMPLE.slice(150)}`).cleanup,
    ).toBe('Removed whitespace')
    expect(one(`${SAMPLE.slice(0, -10)}\n${SAMPLE.slice(-10)}`).cleanup).toBe('Removed whitespace')
  })
  it('does not glue unrelated words', () => {
    expect(one(`${SAMPLE} is my token`).cleanup).toBeNull()
    expect(one(`my token ${SAMPLE}\nhello`).cleanup).toBeNull()
  })
  it('two tokens', () => {
    const r = extractTokens(`{"access_token":"${SAMPLE}","id_token":"${OTHER}"}`)
    expect(r.tokens).toHaveLength(2)
    expect(r.tokens.map((t) => t.name)).toEqual(['access_token', 'id_token'])
    expect(r.cleanup).toBe('Found 2 tokens')
    expect(extractTokens(`${SAMPLE} ${OTHER}`).tokens).toHaveLength(2)
  })
  it('dedupes', () => {
    expect(extractTokens(`${SAMPLE}\n${SAMPLE}`).tokens).toHaveLength(1)
  })
  it('garbage', () => {
    expect(extractTokens('hello world')).toEqual({ tokens: [], cleanup: null })
    expect(extractTokens('eyJhbGci.eyJzdWI.sig').tokens).toEqual([])
    expect(extractTokens('').tokens).toEqual([])
  })
  it('accepts alg none with empty signature', () => {
    const t = makeToken({ a: 1 }, 'none', '')
    expect(extractTokens(`x ${t} ${OTHER}`).tokens.map((x) => x.token)).toEqual([t, OTHER])
  })
})

const toPem = (spki: ArrayBuffer) => {
  const b64 = btoa(String.fromCharCode(...new Uint8Array(spki)))
  return `-----BEGIN PUBLIC KEY-----\n${b64.match(/.{1,64}/g)!.join('\n')}\n-----END PUBLIC KEY-----`
}
const b64u = (b: ArrayBuffer) => {
  return btoa(String.fromCharCode(...new Uint8Array(b)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

describe('verify', () => {
  it('keyKindFor', () => {
    expect(keyKindFor('HS256')).toBe('secret')
    expect(keyKindFor('RS384')).toBe('public-key')
    expect(keyKindFor('ES512')).toBe('public-key')
    expect(keyKindFor('PS256')).toBe('public-key')
    expect(keyKindFor('none')).toBe('none')
    expect(keyKindFor('EdDSA')).toBe('unsupported')
  })
  it('HS256 sample', async () => {
    expect(await verifySignature(SAMPLE, SECRET)).toEqual({ ok: true, alg: 'HS256' })
    expect((await verifySignature(SAMPLE, 'wrong')).ok).toBe(false)
    expect((await verifySignature(SAMPLE, '')).ok).toBe(false)
  })
  it('alg none never verifies', async () => {
    const t = makeToken({ a: 1 }, 'none', '')
    expect(await verifySignature(t, '')).toEqual({
      ok: false,
      reason: 'Unsigned token (alg: none)',
    })
    expect(await verifySignature(t, SECRET)).toEqual({
      ok: false,
      reason: 'Unsigned token (alg: none)',
    })
  })
  it('unsupported alg', async () => {
    expect(await verifySignature(makeToken({}, 'EdDSA'), 'k')).toEqual({
      ok: false,
      reason: 'Unsupported algorithm EdDSA',
    })
  })
  it('bad PEM', async () => {
    const r = await verifySignature(makeToken({}, 'RS256'), 'not a pem')
    expect(r.ok).toBe(false)
    expect(!r.ok && r.reason).toMatch(/PEM/)
    const r2 = await verifySignature(
      makeToken({}, 'RS256'),
      '-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----',
    )
    expect(r2.ok).toBe(false)
  })

  async function roundTrip(
    alg: string,
    genAlg: AlgorithmIdentifier | RsaHashedKeyGenParams | EcKeyGenParams,
    signAlg: AlgorithmIdentifier | EcdsaParams | RsaPssParams,
    bits: string,
  ) {
    const kp = (await crypto.subtle.generateKey(genAlg, true, ['sign', 'verify'])) as CryptoKeyPair
    const other = (await crypto.subtle.generateKey(genAlg, true, [
      'sign',
      'verify',
    ])) as CryptoKeyPair
    const input = `${base64UrlEncode(JSON.stringify({ alg }))}.${base64UrlEncode('{"sub":"x"}')}`
    const sig = await crypto.subtle.sign(signAlg, kp.privateKey, new TextEncoder().encode(input))
    const token = `${input}.${b64u(sig)}`
    const pem = toPem(await crypto.subtle.exportKey('spki', kp.publicKey))
    const otherPem = toPem(await crypto.subtle.exportKey('spki', other.publicKey))
    expect(bits).toBeTruthy()
    expect(await verifySignature(token, pem)).toEqual({ ok: true, alg })
    expect((await verifySignature(token, otherPem)).ok).toBe(false)
  }
  const rsa = (name: string, h: string) => ({
    name,
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: h,
  })
  it('RS256', () =>
    roundTrip('RS256', rsa('RSASSA-PKCS1-v1_5', 'SHA-256'), { name: 'RSASSA-PKCS1-v1_5' }, '256'))
  it('PS384', () =>
    roundTrip('PS384', rsa('RSA-PSS', 'SHA-384'), { name: 'RSA-PSS', saltLength: 48 }, '384'))
  it('ES256', () =>
    roundTrip(
      'ES256',
      { name: 'ECDSA', namedCurve: 'P-256' },
      { name: 'ECDSA', hash: 'SHA-256' },
      '256',
    ))
  it('ES512', () =>
    roundTrip(
      'ES512',
      { name: 'ECDSA', namedCurve: 'P-521' },
      { name: 'ECDSA', hash: 'SHA-512' },
      '512',
    ))
})

describe('identity', () => {
  const tok = SAMPLE
  it('autoLabel chain', () => {
    expect(autoLabel({ email: 'a@b.c', sub: 's' }, tok)).toEqual({
      text: 'a@b.c',
      mono: false,
      source: 'email',
    })
    expect(autoLabel({ preferred_username: 'ada', sub: 's' }, tok)).toEqual({
      text: 'ada',
      mono: false,
      source: 'preferred_username',
    })
    expect(autoLabel({ sub: 's', client_id: 'c' }, tok)).toEqual({
      text: 's',
      mono: true,
      source: 'sub',
    })
    expect(autoLabel({ client_id: 'c', azp: 'z' }, tok)).toEqual({
      text: 'c',
      mono: true,
      source: 'client_id',
    })
    expect(autoLabel({ azp: 'z' }, tok)).toEqual({ text: 'z', mono: true, source: 'azp' })
    expect(autoLabel({ email: '', sub: 5 }, tok)).toEqual({
      text: 'Token …' + fingerprint(tok),
      mono: true,
      source: 'fingerprint',
    })
  })
  it('fingerprint', () => {
    expect(fingerprint(tok)).toBe('Jqgy6uo'.slice(1))
    expect(fingerprint(makeToken({}, 'none', ''))).toHaveLength(6)
    const t = makeToken({}, 'none', '')
    expect(fingerprint(t)).toBe(t.slice(-6))
  })
  it('identicon', () => {
    const a = identicon(tok)
    expect(a).toHaveLength(9)
    expect(identicon(tok)).toEqual(a)
    expect(a.every((n) => n >= -1 && n <= 5)).toBe(true)
    const distinct = new Set(
      Array.from({ length: 30 }, (_, i) => identicon(makeToken({ i })).join(',')),
    )
    expect(distinct.size).toBeGreaterThan(25)
  })
  it('tokenId', () => {
    expect(tokenId(tok)).toMatch(/^[0-9a-f]{16}$/)
    expect(tokenId(tok)).toBe(tokenId(` ${tok}\n`))
    expect(tokenId(tok)).not.toBe(tokenId(OTHER))
  })
})

describe('millisecond timestamps', () => {
  it('reads ms NumericDates the same as seconds', async () => {
    const { describeTimes, expiryStatus, toEpochSeconds } = await import('./claims')
    expect(toEpochSeconds(1796770805000)).toBe(1796770805)
    expect(toEpochSeconds(-5)).toBeUndefined()
    const now = 1796770805000 - 60_000
    expect(describeTimes({ nbf: 1796770805000 }, now, 'UTC').nbf?.human).toBe(
      'Tue 8 Dec 2026, 23:00 UTC',
    )
    expect(expiryStatus({ nbf: 1765180800000, exp: 1796770805000 }, now).state).toBe('valid')
  })
})
