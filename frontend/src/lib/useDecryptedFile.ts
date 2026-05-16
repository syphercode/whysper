// Fetch + decrypt an E2EE channel attachment, exposing a stable blob URL the
// renderer can use. Also decrypts the (optional) encrypted filename + mime
// metadata so the renderer can show the real name and pick the right preview.
// For non-E2EE channels this is a no-op and returns the server URL directly.

import { useEffect, useRef, useState } from 'react';
import { useStore, Attachment } from './store';
import { getToken } from './api';
import { decryptBytesForChannel, decryptFileMetadata } from './e2ee';

interface DecryptedFile {
  /** URL safe to use in <img src> / <video src> / <a href>. May be null while loading. */
  url: string | null;
  /** Filename to display — decrypted if metadata was encrypted, else file.filename. */
  displayName: string;
  /** Mime to use for rendering decisions — decrypted if available, else file.mime_type. */
  displayMime: string | null;
  loading: boolean;
  error: string | null;
  /** Triggers a browser download with the decrypted filename. */
  download: () => Promise<void>;
}

async function authedFetch(url: string): Promise<Response> {
  const token = getToken();
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(url, { credentials: 'include', headers });
}

export function useDecryptedFile(file: Attachment, channelId: string): DecryptedFile {
  const isE2EE = useStore(s => !!s.channels.find(c => c.id === channelId)?.e2ee_enabled);
  const me = useStore(s => s.user);
  const [url, setUrl] = useState<string | null>(isE2EE ? null : file.url);
  const [displayName, setDisplayName] = useState<string>(file.filename);
  const [displayMime, setDisplayMime] = useState<string | null>(file.mime_type ?? null);
  const [loading, setLoading] = useState(isE2EE);
  const [error, setError] = useState<string | null>(null);
  const objectUrlRef = useRef<string | null>(null);

  // Decrypt the filename / mime metadata up front (cheap; just an AES-GCM op).
  useEffect(() => {
    if (!isE2EE || !me) {
      setDisplayName(file.filename);
      setDisplayMime(file.mime_type ?? null);
      return;
    }
    let cancelled = false;
    (async () => {
      const meta = await decryptFileMetadata(channelId, me.id, file.filename, file.key_version ?? 1);
      if (cancelled) return;
      if (meta) {
        setDisplayName(meta.name);
        setDisplayMime(meta.mime);
      } else {
        // Legacy (plaintext filename) — leave as-is.
        setDisplayName(file.filename);
        setDisplayMime(file.mime_type ?? null);
      }
    })();
    return () => { cancelled = true; };
  }, [isE2EE, file.filename, file.mime_type, file.key_version, channelId, me?.id]);

  useEffect(() => {
    if (!isE2EE) {
      setUrl(file.url);
      setLoading(false);
      return;
    }
    if (!me) return;
    let cancelled = false;
    setLoading(true);
    setError(null);

    (async () => {
      try {
        const r = await authedFetch(file.url);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const ciphertext = await r.arrayBuffer();
        const plain = await decryptBytesForChannel(channelId, me.id, ciphertext, file.key_version ?? 1);
        if (cancelled) return;
        if (!plain) {
          setError('decrypt_failed');
          setLoading(false);
          return;
        }
        // Use the decrypted mime if we got one — better-typed blob = better browser handling.
        const mime = displayMime || file.mime_type || 'application/octet-stream';
        const blob = new Blob([plain as BlobPart], { type: mime });
        const objUrl = URL.createObjectURL(blob);
        objectUrlRef.current = objUrl;
        setUrl(objUrl);
        setLoading(false);
      } catch (e: any) {
        if (!cancelled) {
          setError(e.message || 'fetch_failed');
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
    };
  // displayMime is also a dep so we re-build the blob with the right type once decrypted.
  }, [isE2EE, file.url, file.mime_type, file.key_version, channelId, me?.id, displayMime]);

  async function download() {
    if (!isE2EE) {
      window.open(file.url, '_blank', 'noopener');
      return;
    }
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = displayName || 'download';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  return { url, displayName, displayMime, loading, error, download };
}
