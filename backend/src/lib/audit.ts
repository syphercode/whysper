import crypto from 'node:crypto';
import { query } from '../db/index.js';
import { logger } from './logger.js';

interface AuditEntry {
  workspace_id: string;
  actor_id?: string | null;
  actor_email?: string | null;
  ip?: string | null;
  action: string;
  target_type?: string;
  target_id?: string;
  outcome: 'success' | 'denied' | 'error';
  details?: Record<string, unknown>;
}

/**
 * Append a row to the audit log with a SHA-256 hash chain.
 * Each row hashes (prev_hash || canonical_json(this row)) so any tampering
 * breaks the chain and can be detected by replaying the hashes.
 */
export async function audit(entry: AuditEntry): Promise<void> {
  try {
    // Get last row hash for this workspace
    const prev = await query<{ row_hash: string }>(
      'SELECT row_hash FROM audit_log WHERE workspace_id = $1 ORDER BY id DESC LIMIT 1',
      [entry.workspace_id]
    );
    const prev_hash = prev.rows[0]?.row_hash ?? 'GENESIS';

    const canonical = JSON.stringify({
      workspace_id: entry.workspace_id,
      actor_id: entry.actor_id ?? null,
      actor_email: entry.actor_email ?? null,
      ip: entry.ip ?? null,
      action: entry.action,
      target_type: entry.target_type ?? null,
      target_id: entry.target_id ?? null,
      outcome: entry.outcome,
      details: entry.details ?? null
    });

    const row_hash = crypto
      .createHash('sha256')
      .update(prev_hash + '|' + canonical)
      .digest('hex');

    await query(
      `INSERT INTO audit_log
        (workspace_id, actor_id, actor_email, ip, action, target_type, target_id, outcome, details, prev_hash, row_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        entry.workspace_id,
        entry.actor_id ?? null,
        entry.actor_email ?? null,
        entry.ip ?? null,
        entry.action,
        entry.target_type ?? null,
        entry.target_id ?? null,
        entry.outcome,
        entry.details ?? null,
        prev_hash,
        row_hash
      ]
    );
  } catch (err) {
    // Audit failures must be loud — they indicate compliance gaps
    logger.error({ err, entry }, 'AUDIT WRITE FAILED');
  }
}

/**
 * Verify the audit chain for a workspace. Returns the id of the first broken
 * row, or null if the chain is intact.
 */
export async function verifyAuditChain(workspace_id: string): Promise<number | null> {
  const rows = await query<{
    id: number;
    workspace_id: string;
    actor_id: string | null;
    actor_email: string | null;
    ip: string | null;
    action: string;
    target_type: string | null;
    target_id: string | null;
    outcome: string;
    details: any;
    prev_hash: string;
    row_hash: string;
  }>(
    'SELECT * FROM audit_log WHERE workspace_id = $1 ORDER BY id ASC',
    [workspace_id]
  );

  let expected_prev = 'GENESIS';
  for (const row of rows.rows) {
    const canonical = JSON.stringify({
      workspace_id: row.workspace_id,
      actor_id: row.actor_id,
      actor_email: row.actor_email,
      ip: row.ip,
      action: row.action,
      target_type: row.target_type,
      target_id: row.target_id,
      outcome: row.outcome,
      details: row.details
    });
    const expected = crypto.createHash('sha256').update(expected_prev + '|' + canonical).digest('hex');
    if (expected !== row.row_hash || row.prev_hash !== expected_prev) {
      return row.id;
    }
    expected_prev = row.row_hash;
  }
  return null;
}
