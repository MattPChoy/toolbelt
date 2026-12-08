/** Signature verification via WebCrypto. Never logs keys or tokens. */
import { base64UrlDecodeBytes, isBase64Url } from './decode'

export type KeyKind = 'secret' | 'public-key' | 'none' | 'unsupported'
export type VerifyResult = { ok: true; alg: string } | { ok: false; reason: string }

const SUPPORTED = /^(HS|RS|PS|ES)(256|384|512)$/

/** Which kind of key input the UI should show for this alg. */
export function keyKindFor(alg: string): KeyKind {
  if (alg === 'none') return 'none'
  const m = SUPPORTED.exec(alg)
  if (!m) return 'unsupported'
  return m[1] === 'HS' ? 'secret' : 'public-key'
}

/** Extract DER bytes from a PEM SPKI public key. Throws Error with a user-facing message. */
export function pemToSpki(pem: string): Uint8Array {
  const text = pem.trim()
  const m = /-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/.exec(text)
  if (!m) throw new Error('Not a PEM key (missing BEGIN/END PUBLIC KEY lines)')
  const label = m[1]!
  if (label.includes('PRIVATE'))
    throw new Error('That is a private key — paste the public key instead')
  if (label === 'CERTIFICATE')
    throw new Error('Certificates are not supported — paste the SPKI public key (BEGIN PUBLIC KEY)')
  if (label !== 'PUBLIC KEY')
    throw new Error(`Unsupported PEM type "${label}" — expected PUBLIC KEY (SPKI)`)
  const b64 = m[2]!.replace(/\s+/g, '')
  if (!b64 || !/^[A-Za-z0-9+/]+=*$/.test(b64)) throw new Error('PEM body is not valid base64')
  try {
    const bin = atob(b64)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  } catch {
    throw new Error('PEM body is not valid base64')
  }
}

const HASH = { '256': 'SHA-256', '384': 'SHA-384', '512': 'SHA-512' } as const
const CURVE = { '256': 'P-256', '384': 'P-384', '512': 'P-521' } as const

function bs(b: Uint8Array): ArrayBuffer {
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
}

/** Verify a JWT signature. `keyText` is the shared secret (HS*) or a PEM SPKI public key. */
export async function verifySignature(token: string, keyText: string): Promise<VerifyResult> {
  const parts = token.trim().split('.')
  if (parts.length !== 3) return { ok: false, reason: `Expected 3 segments, found ${parts.length}` }
  const [h, p, s] = parts as [string, string, string]
  let alg: unknown
  try {
    alg = JSON.parse(new TextDecoder().decode(base64UrlDecodeBytes(h))).alg
  } catch {
    return { ok: false, reason: "Header isn't valid JSON — segment 1" }
  }
  if (typeof alg !== 'string') return { ok: false, reason: 'Header has no alg' }
  if (alg === 'none') return { ok: false, reason: 'Unsigned token (alg: none)' }
  const m = SUPPORTED.exec(alg)
  if (!m) return { ok: false, reason: `Unsupported algorithm ${alg}` }
  if (!isBase64Url(s)) return { ok: false, reason: "Signature isn't valid base64url — segment 3" }
  if (!keyText) {
    return {
      ok: false,
      reason: alg.startsWith('HS') ? 'Enter the shared secret' : 'Paste a public key (PEM)',
    }
  }
  const [, family, bits] = m as unknown as [
    string,
    'HS' | 'RS' | 'PS' | 'ES',
    '256' | '384' | '512',
  ]
  const hash = HASH[bits]
  const data = new TextEncoder().encode(`${h}.${p}`)
  const sig = base64UrlDecodeBytes(s)
  const subtle = globalThis.crypto.subtle

  try {
    if (family === 'HS') {
      const key = await subtle.importKey(
        'raw',
        bs(new TextEncoder().encode(keyText)),
        { name: 'HMAC', hash },
        false,
        ['verify'],
      )
      const ok = await subtle.verify('HMAC', key, bs(sig), bs(data))
      return ok
        ? { ok: true, alg }
        : { ok: false, reason: 'Signature does not match — wrong secret?' }
    }

    let der: Uint8Array
    try {
      der = pemToSpki(keyText)
    } catch (e) {
      return { ok: false, reason: (e as Error).message }
    }
    let importAlg: RsaHashedImportParams | EcKeyImportParams
    let verifyAlg: AlgorithmIdentifier | RsaPssParams | EcdsaParams
    if (family === 'RS') {
      importAlg = { name: 'RSASSA-PKCS1-v1_5', hash }
      verifyAlg = { name: 'RSASSA-PKCS1-v1_5' }
    } else if (family === 'PS') {
      importAlg = { name: 'RSA-PSS', hash }
      verifyAlg = { name: 'RSA-PSS', saltLength: Number(bits) / 8 }
    } else {
      importAlg = { name: 'ECDSA', namedCurve: CURVE[bits] }
      verifyAlg = { name: 'ECDSA', hash }
    }
    let key: CryptoKey
    try {
      key = await subtle.importKey('spki', bs(der), importAlg, false, ['verify'])
    } catch {
      return {
        ok: false,
        reason: `Key is not a valid ${family === 'ES' ? CURVE[bits] + ' EC' : 'RSA'} public key for ${alg}`,
      }
    }
    const ok = await subtle.verify(verifyAlg, key, bs(sig), bs(data))
    return ok ? { ok: true, alg } : { ok: false, reason: 'Signature does not match — wrong key?' }
  } catch {
    return { ok: false, reason: 'Verification failed' }
  }
}
