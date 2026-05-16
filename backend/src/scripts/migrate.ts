import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool, query } from '../db/index.js';
import { logger } from '../lib/logger.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, '../../migrations');

async function ensureTable() {
  await query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ DEFAULT now()
    )
  `);
}

async function run() {
  await ensureTable();
  const files = (await fs.readdir(MIGRATIONS_DIR)).filter(f => f.endsWith('.sql')).sort();
  for (const f of files) {
    const r = await query<{ filename: string }>('SELECT filename FROM schema_migrations WHERE filename = $1', [f]);
    if (r.rowCount > 0) {
      logger.info({ f }, 'skipping applied migration');
      continue;
    }
    const sql = await fs.readFile(path.join(MIGRATIONS_DIR, f), 'utf-8');
    logger.info({ f }, 'applying migration');
    await query(sql);
    await query('INSERT INTO schema_migrations (filename) VALUES ($1)', [f]);
  }
  logger.info('migrations complete');
  await pool.end();
}

run().catch(err => {
  logger.error({ err }, 'migration failed');
  process.exit(1);
});
