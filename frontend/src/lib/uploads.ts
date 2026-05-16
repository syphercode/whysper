import { getToken } from './api';
import type { Attachment } from './store';

export interface UploadProgress {
  loaded: number;
  total: number;
  percent: number;
}

export class UploadError extends Error {
  constructor(public status: number, public payload: any) {
    super(payload?.error || `HTTP ${status}`);
  }
}

/**
 * Upload a single file to /api/uploads. Uses XHR (not fetch) so we get progress events.
 * Returns the file metadata the server persisted; the caller passes the id to the
 * subsequent POST /api/channels/:id/messages call via `attachment_ids`.
 */
export function uploadFile(
  file: File,
  opts: {
    channelId?: string;
    /** When uploading an E2EE-encrypted blob, the channel-key version used. Server stores it on the row. */
    keyVersion?: number;
    onProgress?: (p: UploadProgress) => void;
    signal?: AbortSignal;
  } = {}
): Promise<Attachment> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const form = new FormData();
    if (opts.channelId) form.append('channel_id', opts.channelId);
    if (opts.keyVersion !== undefined) form.append('key_version', String(opts.keyVersion));
    form.append('file', file, file.name);

    xhr.open('POST', '/api/uploads', true);
    const token = getToken();
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.withCredentials = true;

    xhr.upload.onprogress = (e) => {
      if (!e.lengthComputable || !opts.onProgress) return;
      opts.onProgress({ loaded: e.loaded, total: e.total, percent: Math.round((e.loaded / e.total) * 100) });
    };
    xhr.onload = () => {
      let payload: any = null;
      try { payload = xhr.responseText ? JSON.parse(xhr.responseText) : null; } catch { /* ignore */ }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(payload as Attachment);
      } else {
        reject(new UploadError(xhr.status, payload));
      }
    };
    xhr.onerror = () => reject(new UploadError(0, { error: 'network' }));
    xhr.onabort = () => reject(new UploadError(0, { error: 'aborted' }));

    opts.signal?.addEventListener('abort', () => {
      xhr.abort();
    });

    xhr.send(form);
  });
}

export function humanSize(bytes: number | null | undefined): string {
  if (!bytes && bytes !== 0) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let n = bytes;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(n < 10 && i > 0 ? 1 : 0)} ${units[i]}`;
}

export function isImage(mime: string | null | undefined): boolean {
  return !!mime && mime.startsWith('image/');
}
export function isVideo(mime: string | null | undefined): boolean {
  return !!mime && mime.startsWith('video/');
}
export function isAudio(mime: string | null | undefined): boolean {
  return !!mime && mime.startsWith('audio/');
}
