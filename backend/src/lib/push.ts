// Web Push dispatch. Disabled if VAPID keys aren't set in config.
//
// Pattern:
//   - Frontend subscribes to PushManager, posts { endpoint, p256dh, auth } to
//     POST /api/me/push-subscriptions
//   - On a notifiable event (mention etc), backend calls sendPushToUser(userId, payload)
//   - We iterate that user's subscriptions and call webpush.sendNotification
//   - Expired subscriptions (410/404) are removed

import webpush from 'web-push';
import { config } from '../config/index.js';
import { query } from '../db/index.js';
import { logger } from './logger.js';

let configured = false;
function ensureConfigured() {
  if (configured) return true;
  if (!config.VAPID_PUBLIC_KEY || !config.VAPID_PRIVATE_KEY) return false;
  webpush.setVapidDetails(
    config.VAPID_SUBJECT,
    config.VAPID_PUBLIC_KEY,
    config.VAPID_PRIVATE_KEY
  );
  configured = true;
  return true;
}

export function isPushConfigured(): boolean {
  return !!(config.VAPID_PUBLIC_KEY && config.VAPID_PRIVATE_KEY);
}

export function publicVapidKey(): string | null {
  return config.VAPID_PUBLIC_KEY || null;
}

export interface PushPayload {
  title: string;
  body: string;
  /** Click target inside the app, e.g. `#c/<channel>/m/<message>` */
  url?: string;
  tag?: string;
}

export async function sendPushToUser(userId: string, payload: PushPayload): Promise<void> {
  if (!ensureConfigured()) return;
  const r = await query<{ id: string; endpoint: string; p256dh: string; auth: string }>(
    `SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = $1`,
    [userId]
  );
  if (r.rowCount === 0) return;
  const json = JSON.stringify(payload);
  await Promise.all(r.rows.map(async sub => {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        json,
        { TTL: 60 * 60 * 24 }
      );
      await query(
        `UPDATE push_subscriptions SET last_seen_at = now() WHERE id = $1`,
        [sub.id]
      );
    } catch (err: any) {
      if (err?.statusCode === 410 || err?.statusCode === 404) {
        // Endpoint is dead — clean it up.
        await query('DELETE FROM push_subscriptions WHERE id = $1', [sub.id]);
      } else {
        logger.warn({ err, sub_id: sub.id }, 'push delivery failed');
      }
    }
  }));
}
