import { query } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { AuthContext, PERMS } from '../types/index.js';
import { logger } from '../lib/logger.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config/index.js';

export async function applyRetention(): Promise<{ purged: number }> {
  // Apply each active retention policy. Channel-scoped wins over workspace.
  const policies = await query<{
    id: string; workspace_id: string; scope_type: string; scope_value: string | null; retain_days: number; action: string;
  }>('SELECT * FROM retention_policies WHERE active = TRUE');

  let purged = 0;
  for (const p of policies.rows) {
    let whereExtra = '';
    const params: any[] = [];
    if (p.scope_type === 'channel') {
      params.push(p.scope_value);
      whereExtra = `AND m.channel_id = $${params.length}`;
    } else if (p.scope_type === 'classification') {
      params.push(p.scope_value);
      whereExtra = `AND (m.classification = $${params.length} OR c.classification = $${params.length})`;
    }
    params.push(p.retain_days);
    const retainParam = params.length;
    params.push(p.workspace_id);
    const wsParam = params.length;

    const del = await query(
      `UPDATE messages m SET deleted_at = now()
        FROM channels c
        WHERE c.id = m.channel_id
          AND c.workspace_id = $${wsParam}
          AND m.legal_hold = FALSE
          AND m.deleted_at IS NULL
          AND m.created_at < now() - ($${retainParam} || ' days')::interval
          ${whereExtra}`,
      params
    );
    purged += del.rowCount;
  }

  if (purged > 0) {
    logger.info({ purged }, 'retention applied');
  }
  return { purged };
}

export async function createLegalHold(
  ctx: AuthContext,
  input: { case_name: string; description?: string; custodian_user_ids?: string[]; channel_ids?: string[]; date_from?: Date; date_to?: Date },
  ip: string | null
) {
  if (!ctx.permissions.has(PERMS.LEGAL_HOLD_MANAGE) && !ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }

  const res = await query<{ id: string }>(
    `INSERT INTO legal_holds (workspace_id, case_name, description, custodian_user_ids, channel_ids, date_from, date_to, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [
      ctx.workspace.id, input.case_name, input.description ?? null,
      input.custodian_user_ids ?? [], input.channel_ids ?? [],
      input.date_from ?? null, input.date_to ?? null, ctx.user.id
    ]
  );

  // Flag the in-scope messages
  const flagParams: any[] = [ctx.workspace.id];
  let flagWhere = `c.workspace_id = $1`;
  if (input.custodian_user_ids?.length) {
    flagParams.push(input.custodian_user_ids);
    flagWhere += ` AND m.user_id = ANY($${flagParams.length})`;
  }
  if (input.channel_ids?.length) {
    flagParams.push(input.channel_ids);
    flagWhere += ` AND m.channel_id = ANY($${flagParams.length})`;
  }
  if (input.date_from) {
    flagParams.push(input.date_from);
    flagWhere += ` AND m.created_at >= $${flagParams.length}`;
  }
  if (input.date_to) {
    flagParams.push(input.date_to);
    flagWhere += ` AND m.created_at <= $${flagParams.length}`;
  }
  await query(
    `UPDATE messages m SET legal_hold = TRUE
       FROM channels c
       WHERE c.id = m.channel_id AND ${flagWhere}`,
    flagParams
  );

  await audit({
    workspace_id: ctx.workspace.id, actor_id: ctx.user.id, actor_email: ctx.user.email,
    ip, action: 'legal_hold.create', target_type: 'legal_hold', target_id: res.rows[0].id, outcome: 'success',
    details: { case_name: input.case_name }
  });
  return res.rows[0];
}

export interface LegalHoldSummary {
  id: string;
  case_name: string;
  description: string | null;
  active: boolean;
  created_at: string;
  created_by: string | null;
  custodian_user_ids: string[];
  channel_ids: string[];
  date_from: string | null;
  date_to: string | null;
  /** Count of messages currently flagged that match this hold's predicate. */
  held_message_count: number;
}

export async function listLegalHolds(ctx: AuthContext): Promise<LegalHoldSummary[]> {
  if (!ctx.permissions.has(PERMS.LEGAL_HOLD_MANAGE) && !ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }
  const r = await query<any>(
    `SELECT lh.*,
       (
         SELECT COUNT(*)::int FROM messages m
         JOIN channels c ON c.id = m.channel_id
         WHERE c.workspace_id = $1
           AND m.legal_hold = TRUE
           AND (cardinality(lh.custodian_user_ids) = 0 OR m.user_id = ANY(lh.custodian_user_ids))
           AND (cardinality(lh.channel_ids) = 0 OR m.channel_id = ANY(lh.channel_ids))
           AND (lh.date_from IS NULL OR m.created_at >= lh.date_from)
           AND (lh.date_to IS NULL OR m.created_at <= lh.date_to)
       ) AS held_message_count
     FROM legal_holds lh
     WHERE lh.workspace_id = $1
     ORDER BY lh.created_at DESC`,
    [ctx.workspace.id]
  );
  return r.rows;
}

export async function releaseLegalHold(ctx: AuthContext, hold_id: string, ip: string | null): Promise<void> {
  if (!ctx.permissions.has(PERMS.LEGAL_HOLD_MANAGE) && !ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }
  const hr = await query<{ id: string }>(
    `UPDATE legal_holds SET active = FALSE
       WHERE id = $1 AND workspace_id = $2 RETURNING id`,
    [hold_id, ctx.workspace.id]
  );
  if (hr.rowCount === 0) throw Object.assign(new Error('not_found'), { statusCode: 404 });

  // Recompute every workspace message's legal_hold flag: true iff any remaining
  // active hold still covers it. Expensive but correct, and only runs on release.
  await query(
    `UPDATE messages m SET legal_hold = EXISTS (
       SELECT 1 FROM legal_holds lh
       WHERE lh.workspace_id = $1
         AND lh.active = TRUE
         AND (cardinality(lh.custodian_user_ids) = 0 OR m.user_id = ANY(lh.custodian_user_ids))
         AND (cardinality(lh.channel_ids) = 0 OR m.channel_id = ANY(lh.channel_ids))
         AND (lh.date_from IS NULL OR m.created_at >= lh.date_from)
         AND (lh.date_to IS NULL OR m.created_at <= lh.date_to)
     )
     WHERE m.channel_id IN (SELECT id FROM channels WHERE workspace_id = $1)`,
    [ctx.workspace.id]
  );

  await audit({
    workspace_id: ctx.workspace.id, actor_id: ctx.user.id, actor_email: ctx.user.email,
    ip, action: 'legal_hold.release', target_type: 'legal_hold', target_id: hold_id, outcome: 'success'
  });
}

export interface ExportQuery {
  custodian_user_ids?: string[];
  channel_ids?: string[];
  date_from?: string;
  date_to?: string;
  keywords?: string;
}

export async function listExports(ctx: AuthContext) {
  if (!ctx.permissions.has(PERMS.EDISCOVERY_RUN) && !ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }
  const r = await query<any>(
    `SELECT e.id, e.query, e.format, e.status, e.message_count, e.output_path,
            e.created_at, e.completed_at,
            u.display_name AS requested_by_name
       FROM ediscovery_exports e
       LEFT JOIN users u ON u.id = e.requested_by
       WHERE e.workspace_id = $1
       ORDER BY e.created_at DESC
       LIMIT 100`,
    [ctx.workspace.id]
  );
  return r.rows;
}

// ---- DLP rules CRUD ------------------------------------------------------
export interface DlpRuleInput {
  name: string;
  pattern: string;
  flags?: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  classification?: string | null;
  active?: boolean;
}

export async function listDlpRules(ctx: AuthContext) {
  if (!ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }
  const r = await query<any>(
    `SELECT id, name, pattern, flags, severity, classification, active, created_at, updated_at
       FROM dlp_rules WHERE workspace_id = $1 ORDER BY created_at DESC`,
    [ctx.workspace.id]
  );
  return r.rows;
}

export async function createDlpRule(ctx: AuthContext, input: DlpRuleInput) {
  if (!ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }
  // Validate regex compiles client-side already; double-check here.
  try { new RegExp(input.pattern, input.flags || 'g'); }
  catch { throw Object.assign(new Error('invalid_regex'), { statusCode: 400 }); }
  const r = await query<{ id: string }>(
    `INSERT INTO dlp_rules (workspace_id, name, pattern, flags, severity, classification, active, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7, TRUE), $8) RETURNING id`,
    [ctx.workspace.id, input.name, input.pattern, input.flags ?? 'g',
     input.severity, input.classification ?? null, input.active ?? true, ctx.user.id]
  );
  // Bust the dlp.ts cache so the new rule applies immediately.
  const { bustWorkspaceRulesCache } = await import('../lib/dlp.js');
  bustWorkspaceRulesCache(ctx.workspace.id);
  return r.rows[0];
}

export async function updateDlpRule(ctx: AuthContext, id: string, patch: Partial<DlpRuleInput>) {
  if (!ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }
  if (patch.pattern !== undefined) {
    try { new RegExp(patch.pattern, patch.flags || 'g'); }
    catch { throw Object.assign(new Error('invalid_regex'), { statusCode: 400 }); }
  }
  const sets: string[] = [];
  const params: any[] = [];
  let i = 0;
  function set(col: string, v: any) { params.push(v); sets.push(`${col} = $${++i}`); }
  if (patch.name           !== undefined) set('name', patch.name);
  if (patch.pattern        !== undefined) set('pattern', patch.pattern);
  if (patch.flags          !== undefined) set('flags', patch.flags);
  if (patch.severity       !== undefined) set('severity', patch.severity);
  if (patch.classification !== undefined) set('classification', patch.classification);
  if (patch.active         !== undefined) set('active', patch.active);
  if (sets.length === 0) return { ok: true, changed: 0 };
  sets.push(`updated_at = now()`);
  params.push(id);
  params.push(ctx.workspace.id);
  const r = await query(
    `UPDATE dlp_rules SET ${sets.join(', ')}
      WHERE id = $${++i} AND workspace_id = $${++i}`,
    params
  );
  if (r.rowCount === 0) throw Object.assign(new Error('not_found'), { statusCode: 404 });
  const { bustWorkspaceRulesCache } = await import('../lib/dlp.js');
  bustWorkspaceRulesCache(ctx.workspace.id);
  return { ok: true, changed: r.rowCount };
}

export async function deleteDlpRule(ctx: AuthContext, id: string) {
  if (!ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }
  const r = await query(`DELETE FROM dlp_rules WHERE id = $1 AND workspace_id = $2`,
    [id, ctx.workspace.id]);
  if (r.rowCount === 0) throw Object.assign(new Error('not_found'), { statusCode: 404 });
  const { bustWorkspaceRulesCache } = await import('../lib/dlp.js');
  bustWorkspaceRulesCache(ctx.workspace.id);
  return { ok: true };
}

// ---- Retention policies CRUD --------------------------------------------
export interface RetentionPolicyInput {
  name: string;
  scope_type: 'workspace' | 'channel' | 'classification';
  scope_value?: string | null;
  retain_days: number;
  action?: 'delete' | 'archive';
  active?: boolean;
}

export async function listRetentionPolicies(ctx: AuthContext) {
  if (!ctx.permissions.has(PERMS.RETENTION_MANAGE) && !ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }
  const r = await query<any>(
    `SELECT id, name, scope_type, scope_value, retain_days, action, active, created_at
       FROM retention_policies WHERE workspace_id = $1
       ORDER BY scope_type, name`,
    [ctx.workspace.id]
  );
  return r.rows;
}

export async function createRetentionPolicy(ctx: AuthContext, input: RetentionPolicyInput) {
  if (!ctx.permissions.has(PERMS.RETENTION_MANAGE) && !ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }
  const r = await query<{ id: string }>(
    `INSERT INTO retention_policies (workspace_id, name, scope_type, scope_value, retain_days, action, active)
       VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7, TRUE)) RETURNING id`,
    [ctx.workspace.id, input.name, input.scope_type, input.scope_value ?? null,
     input.retain_days, input.action ?? 'delete', input.active ?? true]
  );
  return r.rows[0];
}

export async function updateRetentionPolicy(ctx: AuthContext, id: string, patch: Partial<RetentionPolicyInput>) {
  if (!ctx.permissions.has(PERMS.RETENTION_MANAGE) && !ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }
  const sets: string[] = [];
  const params: any[] = [];
  let i = 0;
  function set(col: string, v: any) { params.push(v); sets.push(`${col} = $${++i}`); }
  if (patch.name        !== undefined) set('name', patch.name);
  if (patch.scope_type  !== undefined) set('scope_type', patch.scope_type);
  if (patch.scope_value !== undefined) set('scope_value', patch.scope_value);
  if (patch.retain_days !== undefined) set('retain_days', patch.retain_days);
  if (patch.action      !== undefined) set('action', patch.action);
  if (patch.active      !== undefined) set('active', patch.active);
  if (sets.length === 0) return { ok: true, changed: 0 };
  params.push(id);
  params.push(ctx.workspace.id);
  const r = await query(
    `UPDATE retention_policies SET ${sets.join(', ')}
      WHERE id = $${++i} AND workspace_id = $${++i}`,
    params
  );
  if (r.rowCount === 0) throw Object.assign(new Error('not_found'), { statusCode: 404 });
  return { ok: true, changed: r.rowCount };
}

export async function deleteRetentionPolicy(ctx: AuthContext, id: string) {
  if (!ctx.permissions.has(PERMS.RETENTION_MANAGE) && !ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }
  const r = await query(`DELETE FROM retention_policies WHERE id = $1 AND workspace_id = $2`,
    [id, ctx.workspace.id]);
  if (r.rowCount === 0) throw Object.assign(new Error('not_found'), { statusCode: 404 });
  return { ok: true };
}

export async function previewEdiscovery(ctx: AuthContext, query_input: ExportQuery) {
  if (!ctx.permissions.has(PERMS.EDISCOVERY_RUN) && !ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }
  const params: any[] = [ctx.workspace.id];
  let where = 'c.workspace_id = $1 AND m.deleted_at IS NULL';
  if (query_input.custodian_user_ids?.length) {
    params.push(query_input.custodian_user_ids);
    where += ` AND m.user_id = ANY($${params.length})`;
  }
  if (query_input.channel_ids?.length) {
    params.push(query_input.channel_ids);
    where += ` AND m.channel_id = ANY($${params.length})`;
  }
  if (query_input.date_from) {
    params.push(query_input.date_from);
    where += ` AND m.created_at >= $${params.length}`;
  }
  if (query_input.date_to) {
    params.push(query_input.date_to);
    where += ` AND m.created_at <= $${params.length}`;
  }
  if (query_input.keywords) {
    params.push(query_input.keywords);
    where += ` AND m.search_tsv @@ plainto_tsquery('english', $${params.length})`;
  }

  const [countR, sampleR] = await Promise.all([
    query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM messages m JOIN channels c ON c.id = m.channel_id WHERE ${where}`,
      params
    ),
    query<any>(
      `SELECT m.id, m.created_at, m.body, m.classification,
              u.display_name AS author_name, c.display_name AS channel_name
         FROM messages m
         JOIN users u ON u.id = m.user_id
         JOIN channels c ON c.id = m.channel_id
        WHERE ${where}
        ORDER BY m.created_at DESC
        LIMIT 15`,
      params
    )
  ]);

  return {
    message_count: countR.rows[0].n,
    sample: sampleR.rows
  };
}

export async function runEdiscoveryExport(ctx: AuthContext, query_input: ExportQuery, format: 'json' | 'edrm_xml' | 'mbox', ip: string | null) {
  if (!ctx.permissions.has(PERMS.EDISCOVERY_RUN) && !ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }
  const ins = await query<{ id: string }>(
    `INSERT INTO ediscovery_exports (workspace_id, requested_by, query, format, status)
     VALUES ($1, $2, $3, $4, 'running') RETURNING id`,
    [ctx.workspace.id, ctx.user.id, query_input, format]
  );
  const exportId = ins.rows[0].id;

  // Build the query
  const params: any[] = [ctx.workspace.id];
  let where = 'c.workspace_id = $1';
  if (query_input.custodian_user_ids?.length) {
    params.push(query_input.custodian_user_ids);
    where += ` AND m.user_id = ANY($${params.length})`;
  }
  if (query_input.channel_ids?.length) {
    params.push(query_input.channel_ids);
    where += ` AND m.channel_id = ANY($${params.length})`;
  }
  if (query_input.date_from) {
    params.push(query_input.date_from);
    where += ` AND m.created_at >= $${params.length}`;
  }
  if (query_input.date_to) {
    params.push(query_input.date_to);
    where += ` AND m.created_at <= $${params.length}`;
  }
  if (query_input.keywords) {
    params.push(query_input.keywords);
    where += ` AND m.search_tsv @@ plainto_tsquery('english', $${params.length})`;
  }

  const msgs = await query<any>(
    `SELECT m.id, m.created_at, m.body, m.classification, m.channel_id, m.user_id,
            u.email AS author_email, u.display_name AS author_name,
            c.display_name AS channel_name, c.classification AS channel_classification
       FROM messages m
       JOIN users u ON u.id = m.user_id
       JOIN channels c ON c.id = m.channel_id
       WHERE ${where}
       ORDER BY m.created_at ASC`,
    params
  );

  // Write file
  await fs.mkdir(config.STORAGE_LOCAL_PATH + '/exports', { recursive: true });
  const filename = `ediscovery-${exportId}.${format === 'edrm_xml' ? 'xml' : format === 'mbox' ? 'mbox' : 'json'}`;
  const outPath = path.join(config.STORAGE_LOCAL_PATH, 'exports', filename);

  if (format === 'json') {
    await fs.writeFile(outPath, JSON.stringify(msgs.rows, null, 2));
  } else if (format === 'edrm_xml') {
    const xml = renderEDRM(msgs.rows);
    await fs.writeFile(outPath, xml);
  } else {
    const mbox = msgs.rows.map(renderMboxEntry).join('\n');
    await fs.writeFile(outPath, mbox);
  }

  await query(
    `UPDATE ediscovery_exports SET status = 'complete', output_path = $1, message_count = $2, completed_at = now() WHERE id = $3`,
    [outPath, msgs.rowCount, exportId]
  );

  await audit({
    workspace_id: ctx.workspace.id, actor_id: ctx.user.id, actor_email: ctx.user.email,
    ip, action: 'ediscovery.run', target_type: 'export', target_id: exportId, outcome: 'success',
    details: { format, message_count: msgs.rowCount }
  });

  return { id: exportId, message_count: msgs.rowCount, path: outPath };
}

function renderEDRM(messages: any[]): string {
  const docs = messages.map(m => `
  <Document DocId="${m.id}">
    <Tags>
      <Tag TagName="Classification" TagValue="${m.classification ?? m.channel_classification}"/>
      <Tag TagName="Channel" TagValue="${escapeXml(m.channel_name)}"/>
    </Tags>
    <Fields>
      <Field Name="Author"><![CDATA[${m.author_name} <${m.author_email}>]]></Field>
      <Field Name="DateSent">${m.created_at}</Field>
      <Field Name="Body"><![CDATA[${m.body}]]></Field>
    </Fields>
  </Document>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>
<Root>
  <Batch>
    <Documents>${docs}
    </Documents>
  </Batch>
</Root>`;
}

function renderMboxEntry(m: any): string {
  return `From ${m.author_email} ${new Date(m.created_at).toUTCString()}
From: ${m.author_name} <${m.author_email}>
Date: ${new Date(m.created_at).toUTCString()}
Subject: [Whysper] #${m.channel_name}
X-Whysper-Classification: ${m.classification ?? m.channel_classification}
X-Whysper-Message-Id: ${m.id}

${m.body}
`;
}

function escapeXml(s: string): string {
  return s.replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]!));
}
