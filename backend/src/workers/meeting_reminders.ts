import { logger } from '../lib/logger.js';
import { claimUpcomingForReminder } from '../services/meetings.js';
import { broadcastUser } from '../sockets/index.js';

const TICK_MS = 60 * 1000; // every minute
const REMIND_MIN_BEFORE = 0; // include anything starting from now
const REMIND_MAX_BEFORE = 5; // up through 5 minutes out

let timer: NodeJS.Timeout | null = null;

async function tick() {
  try {
    const due = await claimUpcomingForReminder(REMIND_MIN_BEFORE, REMIND_MAX_BEFORE);
    for (const m of due) {
      const payload = {
        meeting_id: m.id,
        title: m.title,
        starts_at: m.starts_at,
        ends_at: m.ends_at,
        channel_id: m.channel_id
      };
      for (const uid of m.participant_ids) {
        broadcastUser(uid, 'meeting:reminder', payload);
      }
    }
    if (due.length > 0) {
      logger.info({ count: due.length }, 'meeting reminders sent');
    }
  } catch (err) {
    logger.error({ err }, 'meeting reminder tick failed');
  }
}

export function startMeetingReminderWorker(): void {
  if (timer) return;
  logger.info({ tick_ms: TICK_MS }, 'meeting reminder worker starting');
  // First tick after a short delay so the socket layer is fully wired.
  setTimeout(tick, 5000);
  timer = setInterval(tick, TICK_MS);
}

export function stopMeetingReminderWorker(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
