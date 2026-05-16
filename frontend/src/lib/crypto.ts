// WebCrypto primitives for E2EE channels.
//
// Algorithms:
//   Identity:    RSA-OAEP-2048 (SHA-256) — wraps/unwraps channel keys
//   Channel:     AES-GCM-256 — encrypts message bodies (per-message random IV)
//
// Everything stays in browser memory or IndexedDB. The server only ever sees
// public keys, wrapped channel keys, and ciphertext.

const RSA_PARAMS: RsaHashedKeyGenParams = {
  name: 'RSA-OAEP',
  modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]),
  hash: 'SHA-256'
};

const RSA_USE: ReadonlyArray<KeyUsage> = ['wrapKey', 'unwrapKey', 'encrypt', 'decrypt'];
const AES_PARAMS: AesKeyGenParams = { name: 'AES-GCM', length: 256 };
const AES_USE: ReadonlyArray<KeyUsage> = ['encrypt', 'decrypt'];

export interface IdentityKeyPair {
  publicKey: CryptoKey;
  privateKey: CryptoKey;
}

/** Generate a long-lived identity keypair. Private key is extractable so we can
 *  persist it to IndexedDB; we never send it over the wire. */
export async function generateIdentityKeyPair(): Promise<IdentityKeyPair> {
  const kp = await crypto.subtle.generateKey(RSA_PARAMS, true, [...RSA_USE]);
  return { publicKey: kp.publicKey, privateKey: kp.privateKey };
}

export async function exportPublicJwk(publicKey: CryptoKey): Promise<JsonWebKey> {
  return crypto.subtle.exportKey('jwk', publicKey);
}

export async function importPublicJwk(jwk: JsonWebKey): Promise<CryptoKey> {
  return crypto.subtle.importKey('jwk', jwk, { name: 'RSA-OAEP', hash: 'SHA-256' }, true, ['wrapKey', 'encrypt']);
}

/** Generate a fresh symmetric channel key (AES-GCM-256). */
export async function generateChannelKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey(AES_PARAMS, true, [...AES_USE]);
}

/** Wrap a channel key for a specific recipient using their RSA public key.
 *  Returns base64 ciphertext suitable for storage. */
export async function wrapChannelKey(channelKey: CryptoKey, recipientPublic: CryptoKey): Promise<string> {
  const wrapped = await crypto.subtle.wrapKey('raw', channelKey, recipientPublic, { name: 'RSA-OAEP' });
  return arrayBufferToBase64(wrapped);
}

/** Unwrap a channel key using this user's private key. */
export async function unwrapChannelKey(wrappedB64: string, myPrivate: CryptoKey): Promise<CryptoKey> {
  const wrapped = base64ToArrayBuffer(wrappedB64);
  return crypto.subtle.unwrapKey(
    'raw',
    wrapped,
    myPrivate,
    { name: 'RSA-OAEP' },
    { name: 'AES-GCM', length: 256 },
    true,
    [...AES_USE]
  );
}

export interface EncryptedPayload {
  /** base64 of: 12-byte IV ‖ ciphertext (AES-GCM auth tag is appended by the API) */
  ciphertext: string;
  /** key version this message was encrypted with (for re-key tracking) */
  key_version: number;
}

export async function encryptText(plaintext: string, channelKey: CryptoKey, keyVersion = 1): Promise<EncryptedPayload> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = new TextEncoder().encode(plaintext);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, channelKey, bytes));
  const merged = new Uint8Array(iv.byteLength + cipher.byteLength);
  merged.set(iv, 0);
  merged.set(cipher, iv.byteLength);
  return { ciphertext: bytesToBase64(merged), key_version: keyVersion };
}

export async function decryptText(payload: EncryptedPayload, channelKey: CryptoKey): Promise<string> {
  const merged = base64ToBytes(payload.ciphertext);
  if (merged.byteLength < 13) throw new Error('ciphertext_too_short');
  const iv = merged.slice(0, 12);
  const cipher = merged.slice(12);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, channelKey, cipher);
  return new TextDecoder().decode(plain);
}

/** Encrypt raw bytes (e.g. a file). Returns [IV (12B)][ciphertext] as a single buffer. */
export async function encryptBytes(plain: Uint8Array, key: CryptoKey): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  // Cast through BufferSource — recent TS lib narrows Uint8Array<ArrayBufferLike>.
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain as BufferSource));
  const merged = new Uint8Array(iv.byteLength + cipher.byteLength);
  merged.set(iv, 0);
  merged.set(cipher, iv.byteLength);
  return merged;
}

/** Decrypt bytes produced by encryptBytes. The first 12 bytes are the IV. */
export async function decryptBytes(packed: Uint8Array, key: CryptoKey): Promise<Uint8Array> {
  if (packed.byteLength < 13) throw new Error('ciphertext_too_short');
  const iv = packed.slice(0, 12);
  const cipher = packed.slice(12);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
  return new Uint8Array(plain);
}

/** SHA-256 fingerprint of a JWK, used as a user-facing key identifier. */
export async function fingerprintJwk(jwk: JsonWebKey): Promise<string> {
  // Canonicalize: drop key_ops/ext and sort keys
  const stripped: Record<string, unknown> = {};
  for (const k of Object.keys(jwk).sort()) {
    if (k === 'key_ops' || k === 'ext' || k === 'alg' || k === 'use') continue;
    stripped[k] = (jwk as any)[k];
  }
  const bytes = new TextEncoder().encode(JSON.stringify(stripped));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return bytesToBase64(new Uint8Array(hash));
}

// ---- passphrase-based wrapping (for multi-device key sync) --------------

const KDF_ITERATIONS_DEFAULT = 600_000;
const KDF_ALG_LABEL = 'PBKDF2-SHA256+AES-GCM-256';

export interface KdfParams {
  algorithm: string;
  salt: Uint8Array;
  iterations: number;
}

/** Derive an AES-GCM wrap key from a passphrase + salt via PBKDF2-SHA256. */
export async function deriveWrapKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number = KDF_ITERATIONS_DEFAULT
): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase) as BufferSource,
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256'
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['wrapKey', 'unwrapKey', 'encrypt', 'decrypt']
  );
}

/** Wrap a CryptoKey (RSA private key) under a wrap key derived from a passphrase.
 *  Returns the wrapped bytes + IV; both are base64-encoded for transport. */
export async function wrapPrivateKey(
  privateKey: CryptoKey,
  wrapKey: CryptoKey
): Promise<{ wrapped: string; iv: string; kdfAlgorithm: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  // wrapKey uses AES-GCM with `additionalData` not needed here.
  const wrapped = await crypto.subtle.wrapKey('pkcs8', privateKey, wrapKey, { name: 'AES-GCM', iv });
  return {
    wrapped: arrayBufferToBase64(wrapped),
    iv: bytesToBase64(iv),
    kdfAlgorithm: KDF_ALG_LABEL
  };
}

/** Unwrap a previously-wrapped RSA private key. Returns the importable CryptoKey. */
export async function unwrapPrivateKey(
  wrappedB64: string,
  ivB64: string,
  wrapKey: CryptoKey
): Promise<CryptoKey> {
  const wrappedBytes = base64ToArrayBuffer(wrappedB64);
  const iv = base64ToBytes(ivB64);
  return crypto.subtle.unwrapKey(
    'pkcs8',
    wrappedBytes,
    wrapKey,
    { name: 'AES-GCM', iv: iv as BufferSource },
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    true,
    ['unwrapKey', 'decrypt']
  );
}

export const KDF_DEFAULTS = {
  algorithm: KDF_ALG_LABEL,
  iterations: KDF_ITERATIONS_DEFAULT
};

// ---- base64 helpers ------------------------------------------------------
export function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.byteLength; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}
export function base64ToBytes(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
export function arrayBufferToBase64(buf: ArrayBuffer): string {
  return bytesToBase64(new Uint8Array(buf));
}
export function base64ToArrayBuffer(b64: string): ArrayBuffer {
  // .buffer is typed as ArrayBufferLike on some lib targets; cast back.
  return base64ToBytes(b64).buffer as ArrayBuffer;
}
