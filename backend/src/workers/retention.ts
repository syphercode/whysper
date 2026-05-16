import { applyRetention } from '../services/governance.js';
import { logger } from '../lib/logger.js';
import { pool } from '../db/index.js';

const INTERVAL_MS = 60 * 60 * 1000; // hourly

async function tick() {
  try {
    const result = await applyRetention();
    logger.info(result, 'retention tick');
  } catch (err) {
    logger.error({ err }, 'retention failed');
  }
}

logger.info({ interval_ms: INTERVAL_MS }, 'retention worker starting');
tick();
setInterval(tick, INTERVAL_MS);

// graceful shutdown
process.on('SIGTERM', async () => {
  logger.info('SIGTERM — shutting down retention worker');
  await pool.end();
  process.exit(0);
});
