// High-level E2EE orchestration that the rest of the app uses. Wraps crypto.ts
// (raw WebCrypto) + keystore.ts (IndexedDB) + the backend's key endpoints.

import { api } from './api';
import {
  generateIdentityKeyPair, generateChannelKey,
  exportPublicJwk, importPublicJwk,
  wrapChannelKey, unwrapChannelKey,
  encryptText, decryptText, fingerprintJwk,
  encryptBytes, decryptBytes,
  deriveWrapKey, wrapPrivateKey, unwrapPrivateKey,
  KDF_DEFAULTS, bytesToBase64, base64ToBytes
} from './crypto';
import {
  getIdentity, putIdentity,
  getChannelKey, setChannelKey, getLatestChannelVersion
} from './keystore';

const ALG = 'RSA-OAEP-256';

interface PublicKeyResp {
  algorithm: string;
  public_jwk: JsonWebKey;
  fingerprint: string | null;
}

interface WrappedKeyResp {
  wrapped_key: string;
  algorithm: string;
  key_version: number;
}

/** Ensure the current user has a local identity keypair and a published public key.
 *  When this generates a fresh keypair the server-stored public key is also overwritten. */
export async function bootstrapIdentity(userId: string): Promise<void> {
  const existing = await getIdentity(userId);
  if (existing) return;
  const kp = await generateIdentityKeyPair();
  await putIdentity(userId, { publicKey: kp.publicKey, privateKey: kp.privateKey });
  const jwk = await exportPublicJwk(kp.publicKey);
  const fingerprint = await fingerprintJwk(jwk);
  await api('/api/me/public-key', {
    method: 'PUT',
    body: JSON.stringify({ algorithm: ALG, public_jwk: jwk, fingerprint })
  });
}

/** Peek at the bootstrap state without mutating anything. Used by AppShell to
 *  decide whether to show the restore-passphrase modal before creating a fresh
 *  identity. */
export async function peekBootstrap(userId: string): Promise<{ hasLocal: boolean; hasServerBundle: boolean }> {
  const hasLocal = !!(await getIdentity(userId));
  let hasServerBundleResult = false;
  if (!hasLocal) {
    try { hasServerBundleResult = await hasServerBundle(); }
    catch { hasServerBundleResult = false; }
  }
  return { hasLocal, hasServerBundle: hasServerBundleResult };
}

/**
 * Fetch + unwrap this user's *latest* wrapped channel key. Caches in IndexedDB
 * under the appropriate version. Returns the key and its version, or null if
 * the server has no wrap for us (typically: we're not a member of an E2EE channel).
 */
export async function ensureChannelKey(
  channelId: string,
  userId: string
): Promise<{ key: CryptoKey; version: number } | null> {
  // Fast-path the latest version we already have locally.
  const latestLocal = await getLatestChannelVersion(channelId);
  if (latestLocal !== null) {
    const cached = await getChannelKey(channelId, latestLocal);
    if (cached) return { key: cached, version: latestLocal };
  }

  const me = await getIdentity(userId);
  if (!me) throw new Error('no_identity');

  let wrap: WrappedKeyResp;
  try {
    wrap = await api<WrappedKeyResp>(`/api/channels/${channelId}/keys/me`);
  } catch (e: any) {
    if (e?.status === 404) return null;
    throw e;
  }
  const key = await unwrapChannelKey(wrap.wrapped_key, me.privateKey);
  await setChannelKey(channelId, wrap.key_version, key);
  return { key, version: wrap.key_version };
}

/** Fetch a *specific* version of the channel key. Used at decrypt time when a
 *  message says it was encrypted with version V we don't yet have locally. */
export async function ensureChannelKeyVersion(
  channelId: string,
  userId: string,
  version: number
): Promise<CryptoKey | null> {
  const cached = await getChannelKey(channelId, version);
  if (cached) return cached;
  // For now, the server only exposes the latest wrap for each user. If the
  // request version equals the server's latest, ensureChannelKey already got it.
  // Otherwise fall back to whatever latest is — for older versions we'd need a
  // dedicated endpoint (kept as a TODO; in practice this only matters if the
  // user holds wraps for v < latest, which happens after a re-key).
  const latest = await ensureChannelKey(channelId, userId);
  if (!latest) return null;
  // If the message's declared version matches what we just fetched, return it.
  // Otherwise we can't decrypt the older message on this device.
  return latest.version === version ? latest.key : null;
}

/** Encrypt a plaintext message for an E2EE channel. Returns ciphertext + the
 *  key_version used so the caller can stamp message metadata. */
export async function encryptForChannel(
  channelId: string,
  userId: string,
  plaintext: string
): Promise<{ ciphertext: string; key_version: number }> {
  const handle = await ensureChannelKey(channelId, userId);
  if (!handle) throw new Error('no_channel_key');
  const payload = await encryptText(plaintext, handle.key);
  return { ciphertext: payload.ciphertext, key_version: handle.version };
}

/** Decrypt a ciphertext blob. The caller passes the key version the sender
 *  stamped on the message metadata (defaults to 1 for legacy messages). */
export async function decryptFromChannel(
  channelId: string,
  userId: string,
  ciphertext: string,
  keyVersion: number = 1
): Promise<string | null> {
  const key = await ensureChannelKeyVersion(channelId, userId, keyVersion);
  if (!key) return null;
  try {
    return await decryptText({ ciphertext, key_version: keyVersion }, key);
  } catch {
    return null;
  }
}

/** Generate a brand-new channel key. */
export async function newChannelKey(): Promise<CryptoKey> {
  return generateChannelKey();
}

// ---- E2EE attachment metadata (filename + mime) -------------------------
//
// We pack the original filename + mime into a small JSON blob, encrypt it with
// the channel key, and use the resulting base64 string AS the upload's
// filename. The server stores filename = ciphertext, mime = octet-stream.
// Readers decrypt it before rendering. Legacy uploads (without this wrapper)
// stay visible as-is because the decrypt attempt just fails.

const ENC_FN_PREFIX = 'e2ee:';      // marker so we don't try to decrypt plaintext

export interface EncryptedFileMeta {
  ciphertextFilename: string;       // what to send as the upload filename
  keyVersion: number;
}

export async function encryptFileMetadata(
  channelId: string,
  userId: string,
  filename: string,
  mime: string
): Promise<EncryptedFileMeta> {
  const handle = await ensureChannelKey(channelId, userId);
  if (!handle) throw new Error('no_channel_key');
  const payload = JSON.stringify({ name: filename, mime });
  const enc = await encryptText(payload, handle.key);
  return {
    ciphertextFilename: ENC_FN_PREFIX + enc.ciphertext,
    keyVersion: handle.version
  };
}

/** Returns the decrypted { name, mime } if the stored filename is an encrypted
 *  metadata blob; otherwise null (meaning treat it as legacy plaintext). */
export async function decryptFileMetadata(
  channelId: string,
  userId: string,
  storedFilename: string,
  keyVersion: number
): Promise<{ name: string; mime: string | null } | null> {
  if (!storedFilename.startsWith(ENC_FN_PREFIX)) return null;
  const ciphertext = storedFilename.slice(ENC_FN_PREFIX.length);
  const plain = await decryptFromChannel(channelId, userId, ciphertext, keyVersion);
  if (!plain) return null;
  try {
    const parsed = JSON.parse(plain);
    if (typeof parsed?.name !== 'string') return null;
    return { name: parsed.name, mime: typeof parsed.mime === 'string' ? parsed.mime : null };
  } catch {
    return null;
  }
}

/** Encrypt a file's bytes with this channel's current key. Returns ciphertext
 *  blob + the key_version used so the caller can stamp the upload form. */
export async function encryptFileForChannel(
  channelId: string,
  userId: string,
  file: File
): Promise<{ blob: Blob; key_version: number }> {
  const handle = await ensureChannelKey(channelId, userId);
  if (!handle) throw new Error('no_channel_key');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const packed = await encryptBytes(bytes, handle.key);
  return {
    blob: new Blob([packed as BlobPart], { type: 'application/octet-stream' }),
    key_version: handle.version
  };
}

/** Decrypt attachment bytes that were encrypted with a specific key version. */
export async function decryptBytesForChannel(
  channelId: string,
  userId: string,
  packed: ArrayBuffer,
  keyVersion: number = 1
): Promise<Uint8Array | null> {
  const key = await ensureChannelKeyVersion(channelId, userId, keyVersion);
  if (!key) return null;
  try {
    return await decryptBytes(new Uint8Array(packed), key);
  } catch {
    return null;
  }
}

async function wrapForRecipientsAtKey(
  channelKey: CryptoKey,
  recipientUserIds: string[]
): Promise<Array<{ user_id: string; wrapped_key: string }>> {
  const out: Array<{ user_id: string; wrapped_key: string }> = [];
  for (const uid of recipientUserIds) {
    try {
      const pk = await api<PublicKeyResp>(`/api/users/${uid}/public-key`);
      const recipientKey = await importPublicJwk(pk.public_jwk);
      const wrapped = await wrapChannelKey(channelKey, recipientKey);
      out.push({ user_id: uid, wrapped_key: wrapped });
    } catch {
      /* Recipient hasn't bootstrapped — skip; they'll get the key later. */
    }
  }
  return out;
}

/** Public legacy export — used by NewChannelModal at v1. */
export async function wrapForRecipients(
  channelKey: CryptoKey,
  recipientUserIds: string[]
): Promise<Array<{ user_id: string; wrapped_key: string; key_version: number }>> {
  const wraps = await wrapForRecipientsAtKey(channelKey, recipientUserIds);
  return wraps.map(w => ({ ...w, key_version: 1 }));
}

/** Provision a fresh channel key for the current user at version 1.
 *  Used at channel creation when the caller is the only initial member. */
export async function provisionChannelForSelf(channelId: string, userId: string): Promise<CryptoKey> {
  const key = await newChannelKey();
  const wraps = await wrapForRecipientsAtKey(key, [userId]);
  if (wraps.length === 0) throw new Error('no_public_key');
  await api(`/api/channels/${channelId}/keys`, {
    method: 'POST',
    body: JSON.stringify({ keys: wraps.map(w => ({ ...w, key_version: 1 })) })
  });
  await setChannelKey(channelId, 1, key);
  return key;
}

/** Wrap and publish the channel's *current* key for a new member. */
export async function publishKeyToMember(
  channelId: string,
  userId: string,
  newMemberId: string
): Promise<boolean> {
  const handle = await ensureChannelKey(channelId, userId);
  if (!handle) return false;
  const wraps = await wrapForRecipientsAtKey(handle.key, [newMemberId]);
  if (wraps.length === 0) return false;
  await api(`/api/channels/${channelId}/keys`, {
    method: 'POST',
    body: JSON.stringify({ keys: wraps.map(w => ({ ...w, key_version: handle.version })) })
  });
  return true;
}

// ---- Passphrase-wrapped bundle (multi-device key sync) ------------------

interface KeyBundleResp {
  algorithm: string;
  kdf_salt: string;          // base64
  kdf_iterations: number;
  wrap_iv: string;           // base64
  wrapped_private_key: string; // base64
}

/** Does the server hold a wrapped bundle for the current user? */
export async function hasServerBundle(): Promise<boolean> {
  try {
    await api<KeyBundleResp>('/api/me/key-bundle');
    return true;
  } catch (e: any) {
    if (e?.status === 404) return false;
    throw e;
  }
}

/** Encrypt the current local identity's private key with `passphrase` and
 *  upload it. Idempotent: replaces any existing bundle. */
export async function enrollPassphrase(userId: string, passphrase: string): Promise<void> {
  const identity = await getIdentity(userId);
  if (!identity) throw new Error('no_identity');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const wrapKey = await deriveWrapKey(passphrase, salt, KDF_DEFAULTS.iterations);
  const { wrapped, iv, kdfAlgorithm } = await wrapPrivateKey(identity.privateKey, wrapKey);
  await api('/api/me/key-bundle', {
    method: 'PUT',
    body: JSON.stringify({
      algorithm: kdfAlgorithm,
      kdf_salt: bytesToBase64(salt),
      kdf_iterations: KDF_DEFAULTS.iterations,
      wrap_iv: iv,
      wrapped_private_key: wrapped
    })
  });
}

/** Fetch the server's wrapped bundle, decrypt with `passphrase`, and store the
 *  resulting identity locally. Returns true on success; throws on wrong passphrase. */
export async function restoreFromPassphrase(userId: string, passphrase: string): Promise<void> {
  const bundle = await api<KeyBundleResp>('/api/me/key-bundle');
  const salt = base64ToBytes(bundle.kdf_salt);
  const wrapKey = await deriveWrapKey(passphrase, salt, bundle.kdf_iterations);
  let privateKey: CryptoKey;
  try {
    privateKey = await unwrapPrivateKey(bundle.wrapped_private_key, bundle.wrap_iv, wrapKey);
  } catch {
    // AES-GCM throws on auth-tag mismatch → wrong passphrase.
    throw new Error('wrong_passphrase');
  }
  // Re-derive the public key by reading the stored server public key.
  // (Faster than rebuilding from the private key — and we want it to match what others wrap to.)
  const pubR = await api<{ algorithm: string; public_jwk: JsonWebKey }>(`/api/users/${userId}/public-key`);
  const publicKey = await importPublicJwk(pubR.public_jwk);
  await putIdentity(userId, { publicKey, privateKey });
}

/** Wipe the server-side bundle (e.g. user rotated passphrases and wants to start over). */
export async function clearServerBundle(): Promise<void> {
  await api('/api/me/key-bundle', { method: 'DELETE' });
}

/**
 * Re-key the channel: generate a brand-new AES key, wrap it for every current
 * member, and publish at the server-assigned next version. The removed user
 * (anyone NOT in `currentMemberIds`) doesn't get a wrap and so can't decrypt
 * future messages.
 */
export async function rekeyChannel(
  channelId: string,
  userId: string,
  currentMemberIds: string[]
): Promise<number> {
  if (!currentMemberIds.includes(userId)) currentMemberIds.push(userId);
  const newKey = await newChannelKey();
  const wraps = await wrapForRecipientsAtKey(newKey, currentMemberIds);
  if (wraps.length === 0) throw new Error('no_public_keys');
  const r = await api<{ key_version: number }>(`/api/channels/${channelId}/rekey`, {
    method: 'POST',
    body: JSON.stringify({ keys: wraps })
  });
  await setChannelKey(channelId, r.key_version, newKey);
  return r.key_version;
}
