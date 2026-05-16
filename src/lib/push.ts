// Frontend Web Push enrollment. The backend exposes:
//   GET  /api/push/vapid-key             → { enabled, public_key }
//   POST /api/me/push-subscriptions      → upserts a subscription for the user
//   DELETE /api/me/push-subscriptions    → removes one by endpoint
//
// We never store the subscription on the frontend — it lives in the service
// worker's PushManager, and we re-derive it on every check.

import { api } from './api';

function urlBase64ToUint8Array(b64: string): Uint8Array {
  const padding = '='.repeat((4 - (b64.length % 4)) % 4);
  const base64 = (b64 + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export interface PushStatus {
  supported: boolean;
  serverEnabled: boolean;
  permission: NotificationPermission | 'unsupported';
  subscribed: boolean;
}

async function getRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return null;
  return await navigator.serviceWorker.ready;
}

export async function pushStatus(): Promise<PushStatus> {
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (!supported) return { supported: false, serverEnabled: false, permission: 'unsupported', subscribed: false };
  let serverEnabled = false;
  try {
    const r = await api<{ enabled: boolean }>('/api/push/vapid-key');
    serverEnabled = !!r.enabled;
  } catch { /* keep false */ }
  const reg = await getRegistration();
  const sub = reg ? await reg.pushManager.getSubscription() : null;
  return {
    supported,
    serverEnabled,
    permission: Notification.permission,
    subscribed: !!sub
  };
}

export async function enablePush(): Promise<{ ok: true } | { ok: false; reason: string }> {
  const reg = await getRegistration();
  if (!reg) return { ok: false, reason: 'unsupported' };
  const meta = await api<{ enabled: boolean; public_key: string | null }>('/api/push/vapid-key');
  if (!meta.enabled || !meta.public_key) return { ok: false, reason: 'server_disabled' };
  if (Notification.permission === 'denied') return { ok: false, reason: 'permission_denied' };
  if (Notification.permission === 'default') {
    const p = await Notification.requestPermission();
    if (p !== 'granted') return { ok: false, reason: 'permission_denied' };
  }
  const sub = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(meta.public_key) as BufferSource
  });
  await api('/api/me/push-subscriptions', {
    method: 'POST',
    body: JSON.stringify({
      endpoint: sub.endpoint,
      keys: sub.toJSON().keys,
      user_agent: navigator.userAgent.slice(0, 256)
    })
  });
  return { ok: true };
}

export async function disablePush(): Promise<void> {
  const reg = await getRegistration();
  if (!reg) return;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return;
  try {
    await api('/api/me/push-subscriptions', {
      method: 'DELETE',
      body: JSON.stringify({ endpoint: sub.endpoint })
    });
  } catch { /* try to unsubscribe locally even if server call fails */ }
  await sub.unsubscribe();
}
