// IndexedDB-backed key storage. Persists:
//   - The user's identity keypair (CryptoKey objects — IndexedDB serializes them natively)
//   - Per-channel unwrapped AES keys, keyed by (channel_id, key_version)
//
// Channel keys are also kept in an in-memory Map for fast access during a
// session. IndexedDB acts as warm storage so we don't re-fetch + unwrap every
// reload.

const DB_NAME = 'sc-keys';
const DB_VERSION = 2;          // bumped from 1 — adds latest_version store
const STORE_IDENTITY = 'identity';
const STORE_CHANNEL  = 'channel_keys';
const STORE_LATEST   = 'channel_latest';

let dbPromise: Promise<IDBDatabase> | null = null;
function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_IDENTITY)) db.createObjectStore(STORE_IDENTITY);
      if (!db.objectStoreNames.contains(STORE_CHANNEL))  db.createObjectStore(STORE_CHANNEL);
      if (!db.objectStoreNames.contains(STORE_LATEST))   db.createObjectStore(STORE_LATEST);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function tx(store: string, mode: IDBTransactionMode): Promise<IDBObjectStore> {
  const db = await openDb();
  return db.transaction(store, mode).objectStore(store);
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror   = () => reject(req.error);
  });
}

// ---- identity keypair (keyed by user_id) --------------------------------
export interface StoredIdentity {
  publicKey: CryptoKey;
  privateKey: CryptoKey;
}

export async function getIdentity(userId: string): Promise<StoredIdentity | null> {
  const store = await tx(STORE_IDENTITY, 'readonly');
  return reqToPromise<StoredIdentity | undefined>(store.get(userId) as IDBRequest)
    .then(v => v ?? null);
}

export async function putIdentity(userId: string, id: StoredIdentity): Promise<void> {
  const store = await tx(STORE_IDENTITY, 'readwrite');
  await reqToPromise(store.put(id, userId) as IDBRequest);
}

// ---- channel keys (keyed by `${channelId}::${version}`) -----------------
const channelMemCache = new Map<string, CryptoKey>();
const channelLatest = new Map<string, number>();

function k(channelId: string, version: number): string {
  return `${channelId}::${version}`;
}

export async function setChannelKey(channelId: string, version: number, key: CryptoKey): Promise<void> {
  channelMemCache.set(k(channelId, version), key);
  const prev = channelLatest.get(channelId) ?? 0;
  if (version > prev) channelLatest.set(channelId, version);
  // Persist both
  await Promise.all([
    tx(STORE_CHANNEL, 'readwrite').then(s => s.put(key, k(channelId, version))),
    tx(STORE_LATEST, 'readwrite').then(s => s.put(channelLatest.get(channelId), channelId))
  ]);
}

export async function getChannelKey(channelId: string, version: number): Promise<CryptoKey | null> {
  const cached = channelMemCache.get(k(channelId, version));
  if (cached) return cached;
  const store = await tx(STORE_CHANNEL, 'readonly');
  const v = await reqToPromise<CryptoKey | undefined>(store.get(k(channelId, version)) as IDBRequest);
  if (v) channelMemCache.set(k(channelId, version), v);
  return v ?? null;
}

/** Returns the highest known channel-key version seen on this device. */
export async function getLatestChannelVersion(channelId: string): Promise<number | null> {
  const cached = channelLatest.get(channelId);
  if (cached) return cached;
  const store = await tx(STORE_LATEST, 'readonly');
  const v = await reqToPromise<number | undefined>(store.get(channelId) as IDBRequest);
  if (v) channelLatest.set(channelId, v);
  return v ?? null;
}

export async function clearChannelKey(channelId: string): Promise<void> {
  for (const cacheKey of channelMemCache.keys()) {
    if (cacheKey.startsWith(`${channelId}::`)) channelMemCache.delete(cacheKey);
  }
  channelLatest.delete(channelId);
  // Best-effort: enumerate IndexedDB and delete matching keys
  const store = await tx(STORE_CHANNEL, 'readwrite');
  const cursorReq = store.openCursor();
  await new Promise<void>((resolve, reject) => {
    cursorReq.onsuccess = () => {
      const cur = cursorReq.result;
      if (!cur) return resolve();
      if (typeof cur.key === 'string' && (cur.key as string).startsWith(`${channelId}::`)) {
        cur.delete();
      }
      cur.continue();
    };
    cursorReq.onerror = () => reject(cursorReq.error);
  });
  const latest = await tx(STORE_LATEST, 'readwrite');
  await reqToPromise(latest.delete(channelId) as IDBRequest);
}

/** Wipe everything (sign-out). */
export async function wipeKeystore(): Promise<void> {
  channelMemCache.clear();
  channelLatest.clear();
  const db = await openDb();
  for (const name of [STORE_IDENTITY, STORE_CHANNEL, STORE_LATEST]) {
    await reqToPromise(db.transaction(name, 'readwrite').objectStore(name).clear() as IDBRequest);
  }
}
