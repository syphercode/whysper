import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authPlugin } from '../middleware/auth.js';
import { summarizeChannel, smartSearch, draftAssist, transformText, catchMeUp, extractActionItems } from '../services/ai.js';
import { startOrJoinHuddle, endHuddleForChannel, getActiveHuddleForChannel } from '../services/huddles.js';
import { broadcastChannel } from '../sockets/index.js';
import { createIncomingWebhook, postViaIncomingWebhook, executeSlashCommand } from '../services/integrations.js';
import {
  createLegalHold, runEdiscoveryExport, listLegalHolds, releaseLegalHold,
  listExports, previewEdiscovery,
  listDlpRules, createDlpRule, updateDlpRule, deleteDlpRule,
  listRetentionPolicies, createRetentionPolicy, updateRetentionPolicy, deleteRetentionPolicy
} from '../services/governance.js';
import {
  listInvitations, createInvitation, revokeInvitation,
  lookupInvitation, acceptInvitation
} from '../services/invitations.js';
import {
  adminListUsers, adminCreateUser, adminSetUserStatus,
  adminGrantRole, adminRevokeRole, adminResetPassword, listRoles,
  listKnownPermissions, createRole, updateRole, deleteRole, updateWorkspace,
  adminAddUserToWorkspace, adminRemoveUserFromWorkspace, adminListUserWorkspaces
} from '../services/accounts.js';
import { createWorkspace } from '../services/workspaces.js';
import { verifyAuditChain } from '../lib/audit.js';
import { query } from '../db/index.js';
import { PERMS } from '../types/index.js';

export async function aiRoutes(app: FastifyInstance) {
  app.addHook('preHandler', authPlugin);

  // Transparency endpoint. Tells the UI exactly what the AI assistant can
  // and can't access, so a privacy chip in the channel header can be
  // accurate instead of generic. Addresses the cross-vendor "AI/privacy
  // concerns around message scanning" complaint.
  app.get('/api/ai/status', async () => {
    const { config } = await import('../config/index.js');
    const { getAiClient } = await import('../services/ai-clients.js');
    const ai = getAiClient();
    return {
      enabled: !!ai && config.AI_ENABLED,
      provider: config.AI_PROVIDER ?? null,
      ceiling: config.AI_CLASSIFICATION_CEILING ?? null,
      // E2EE channels are excluded regardless of ceiling.
      excludes_e2ee: true,
      // What user actions are gated to user-initiated calls (no passive scan).
      user_initiated_only: true
    };
  });

  app.post('/api/ai/summarize', async (req, reply) => {
    const Body = z.object({ channel_id: z.string().uuid(), hours: z.number().int().positive().max(168).optional() });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    try {
      return { summary: await summarizeChannel(req.auth!, parsed.data) };
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });

  app.post('/api/ai/search', async (req, reply) => {
    const { q } = req.body as any;
    if (!q) return reply.code(400).send({ error: 'q_required' });
    return smartSearch(req.auth!, q);
  });

  app.post('/api/ai/draft', async (req, reply) => {
    const { prompt, tone } = req.body as any;
    if (!prompt) return reply.code(400).send({ error: 'prompt_required' });
    return { draft: await draftAssist(req.auth!, prompt, tone) };
  });

  app.post('/api/ai/catch-me-up', async (req, reply) => {
    const Body = z.object({ channel_id: z.string().uuid() });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    try {
      return await catchMeUp(req.auth!, parsed.data.channel_id);
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });

  app.post('/api/ai/action-items', async (req, reply) => {
    const Body = z.object({
      channel_id: z.string().uuid(),
      hours: z.number().int().positive().max(168).optional(),
      thread_root_id: z.string().uuid().optional()
    });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    try {
      return await extractActionItems(req.auth!, parsed.data);
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });

  app.post('/api/ai/transform', async (req, reply) => {
    const Body = z.object({
      kind: z.enum(['rephrase', 'formal', 'casual', 'shorter', 'longer', 'fix_grammar', 'translate']),
      text: z.string().min(1).max(20_000),
      language: z.string().min(1).max(64).optional()
    });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input', issues: parsed.error.issues });
    try {
      const result = await transformText(req.auth!, parsed.data.kind, parsed.data.text, parsed.data.language);
      return { result };
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });
}

export async function huddleRoutes(app: FastifyInstance) {
  app.addHook('preHandler', authPlugin);

  app.post('/api/channels/:channel_id/huddle', async (req, reply) => {
    const { channel_id } = req.params as any;
    try {
      const result = await startOrJoinHuddle(req.auth!, channel_id, req.ip ?? null);
      // If this call *created* the huddle (not just joined an existing one), tell the channel.
      // startOrJoinHuddle returns a flag for that case.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      if ((result as any).isNew) {
        broadcastChannel(channel_id, 'huddle:started', {
          channel_id,
          huddle_id: result.huddle_id,
          room: result.room,
          started_by: result.started_by,
          started_at: result.started_at
        });
      }
      return result;
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });

  app.get('/api/channels/:channel_id/huddle/active', async (req, reply) => {
    const { channel_id } = req.params as any;
    try {
      const active = await getActiveHuddleForChannel(req.auth!, channel_id);
      return { huddle: active };
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });

  app.post('/api/huddles/:id/end', async (req, reply) => {
    const { id } = req.params as any;
    try {
      const ended = await endHuddleForChannel(req.auth!, id, req.ip ?? null);
      if (ended) {
        broadcastChannel(ended.channel_id, 'huddle:ended', {
          channel_id: ended.channel_id,
          huddle_id: id
        });
      }
      return { ok: true };
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });
}

export async function integrationRoutes(app: FastifyInstance) {
  // Incoming webhook POST — token-authenticated, no user session.
  // Accepts a plain string body OR a JSON payload from GitHub/Jira/Grafana;
  // the webhook's stored `kind` decides how to format the message.
  app.post('/api/hooks/incoming/:token', async (req, reply) => {
    const { token } = req.params as any;
    const body = req.body as any;
    const isJsonObject = body && typeof body === 'object' && !Array.isArray(body);
    // Fallback text: prefer common Slack-style fields, then a JSON dump, then
    // a sentinel so we always have *something* to log if formatting fails.
    const fallbackText = typeof body === 'string'
      ? body
      : (isJsonObject ? (body.text ?? body.message ?? JSON.stringify(body).slice(0, 1000)) : '');
    try {
      const result = await postViaIncomingWebhook(
        token,
        String(fallbackText || '(empty payload)'),
        isJsonObject ? body : undefined,
        req.headers as Record<string, string | string[] | undefined>
      );
      return result;
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });

  // Authenticated webhook management. Optional `kind` selects a formatter
  // for inbound payloads ('generic' | 'github' | 'jira' | 'grafana').
  app.post('/api/channels/:channel_id/webhooks/incoming', { preHandler: authPlugin }, async (req, reply) => {
    const { channel_id } = req.params as any;
    const { name, kind } = req.body as any;
    const safeKind = (['generic','github','jira','grafana'] as const).includes(kind) ? kind : 'generic';
    try {
      return await createIncomingWebhook(req.auth!, channel_id, name ?? 'Webhook', req.ip ?? null, safeKind);
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });

  // Slash command
  app.post('/api/commands/execute', { preHandler: authPlugin }, async (req, reply) => {
    const { trigger, text, channel_id } = req.body as any;
    return executeSlashCommand(req.auth!, trigger, text ?? '', channel_id);
  });
}

export async function adminRoutes(app: FastifyInstance) {
  app.addHook('preHandler', authPlugin);

  // Audit log view
  app.get('/api/admin/audit', async (req, reply) => {
    if (!req.auth!.permissions.has(PERMS.AUDIT_VIEW) && !req.auth!.permissions.has(PERMS.WORKSPACE_ADMIN)) {
      return reply.code(403).send({ error: 'forbidden' });
    }
    const { limit, before, actor_id, action, outcome, after, until } = req.query as any;
    const params: any[] = [req.auth!.workspace.id];
    let where = 'workspace_id = $1';
    if (before)   { params.push(before);   where += ` AND id < $${params.length}`; }
    if (actor_id) { params.push(actor_id); where += ` AND actor_id = $${params.length}`; }
    if (action)   { params.push(`%${String(action).toLowerCase()}%`); where += ` AND lower(action) LIKE $${params.length}`; }
    if (outcome)  { params.push(outcome);  where += ` AND outcome = $${params.length}`; }
    if (after)    { params.push(after);    where += ` AND created_at >= $${params.length}`; }
    if (until)    { params.push(until);    where += ` AND created_at <  $${params.length}`; }
    params.push(Math.min(Number(limit) || 50, 500));
    const res = await query(`SELECT * FROM audit_log WHERE ${where} ORDER BY id DESC LIMIT $${params.length}`, params);
    return { entries: res.rows };
  });

  app.get('/api/admin/audit/verify', async (req, reply) => {
    if (!req.auth!.permissions.has(PERMS.AUDIT_VIEW) && !req.auth!.permissions.has(PERMS.WORKSPACE_ADMIN)) {
      return reply.code(403).send({ error: 'forbidden' });
    }
    const broken = await verifyAuditChain(req.auth!.workspace.id);
    return { intact: broken === null, broken_at_id: broken };
  });

  // Legal hold
  app.post('/api/admin/legal-holds', async (req, reply) => {
    const Body = z.object({
      case_name: z.string().min(1),
      description: z.string().optional(),
      custodian_user_ids: z.array(z.string().uuid()).optional(),
      channel_ids: z.array(z.string().uuid()).optional(),
      date_from: z.string().datetime().optional(),
      date_to: z.string().datetime().optional()
    });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    try {
      return await createLegalHold(req.auth!, {
        ...parsed.data,
        date_from: parsed.data.date_from ? new Date(parsed.data.date_from) : undefined,
        date_to: parsed.data.date_to ? new Date(parsed.data.date_to) : undefined
      }, req.ip ?? null);
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });

  app.get('/api/admin/legal-holds', async (req, reply) => {
    try {
      return { holds: await listLegalHolds(req.auth!) };
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });

  app.post('/api/admin/legal-holds/:id/release', async (req, reply) => {
    const { id } = req.params as any;
    try {
      await releaseLegalHold(req.auth!, id, req.ip ?? null);
      return { ok: true };
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });

  app.get('/api/admin/ediscovery', async (req, reply) => {
    try {
      return { exports: await listExports(req.auth!) };
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });

  app.post('/api/admin/ediscovery/preview', async (req, reply) => {
    const Body = z.object({
      query: z.object({
        custodian_user_ids: z.array(z.string().uuid()).optional(),
        channel_ids: z.array(z.string().uuid()).optional(),
        date_from: z.string().optional(),
        date_to: z.string().optional(),
        keywords: z.string().optional()
      })
    });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    try {
      return await previewEdiscovery(req.auth!, parsed.data.query);
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });

  // eDiscovery export
  app.post('/api/admin/ediscovery', async (req, reply) => {
    const Body = z.object({
      query: z.object({
        custodian_user_ids: z.array(z.string().uuid()).optional(),
        channel_ids: z.array(z.string().uuid()).optional(),
        date_from: z.string().optional(),
        date_to: z.string().optional(),
        keywords: z.string().optional()
      }),
      format: z.enum(['json', 'edrm_xml', 'mbox']).default('json')
    });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    try {
      return await runEdiscoveryExport(req.auth!, parsed.data.query, parsed.data.format, req.ip ?? null);
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });

  // ---- DLP rules ---------------------------------------------------------
  app.get('/api/admin/dlp/rules', async (req, reply) => {
    try { return { rules: await listDlpRules(req.auth!) }; }
    catch (e: any) { return reply.code(e.statusCode ?? 500).send({ error: e.message }); }
  });

  const DlpInput = z.object({
    name: z.string().min(1).max(128),
    pattern: z.string().min(1).max(2000),
    flags: z.string().max(8).optional(),
    severity: z.enum(['low','medium','high','critical']),
    classification: z.string().max(32).nullable().optional(),
    active: z.boolean().optional()
  });

  app.post('/api/admin/dlp/rules', async (req, reply) => {
    const parsed = DlpInput.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    try { return await createDlpRule(req.auth!, parsed.data); }
    catch (e: any) { return reply.code(e.statusCode ?? 500).send({ error: e.message }); }
  });

  app.patch('/api/admin/dlp/rules/:id', async (req, reply) => {
    const { id } = req.params as any;
    const parsed = DlpInput.partial().safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    try { return await updateDlpRule(req.auth!, id, parsed.data); }
    catch (e: any) { return reply.code(e.statusCode ?? 500).send({ error: e.message }); }
  });

  app.delete('/api/admin/dlp/rules/:id', async (req, reply) => {
    const { id } = req.params as any;
    try { return await deleteDlpRule(req.auth!, id); }
    catch (e: any) { return reply.code(e.statusCode ?? 500).send({ error: e.message }); }
  });

  // ---- Retention policies ------------------------------------------------
  app.get('/api/admin/retention', async (req, reply) => {
    try { return { policies: await listRetentionPolicies(req.auth!) }; }
    catch (e: any) { return reply.code(e.statusCode ?? 500).send({ error: e.message }); }
  });

  const RetInput = z.object({
    name: z.string().min(1).max(128),
    scope_type: z.enum(['workspace','channel','classification']),
    scope_value: z.string().max(128).nullable().optional(),
    retain_days: z.number().int().positive().max(36500),
    action: z.enum(['delete','archive']).optional(),
    active: z.boolean().optional()
  });

  app.post('/api/admin/retention', async (req, reply) => {
    const parsed = RetInput.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    try { return await createRetentionPolicy(req.auth!, parsed.data); }
    catch (e: any) { return reply.code(e.statusCode ?? 500).send({ error: e.message }); }
  });

  app.patch('/api/admin/retention/:id', async (req, reply) => {
    const { id } = req.params as any;
    const parsed = RetInput.partial().safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    try { return await updateRetentionPolicy(req.auth!, id, parsed.data); }
    catch (e: any) { return reply.code(e.statusCode ?? 500).send({ error: e.message }); }
  });

  app.delete('/api/admin/retention/:id', async (req, reply) => {
    const { id } = req.params as any;
    try { return await deleteRetentionPolicy(req.auth!, id); }
    catch (e: any) { return reply.code(e.statusCode ?? 500).send({ error: e.message }); }
  });

  // ---- Invitations -------------------------------------------------------
  app.get('/api/admin/invitations', async (req, reply) => {
    try { return { invitations: await listInvitations(req.auth!) }; }
    catch (e: any) { return reply.code(e.statusCode ?? 500).send({ error: e.message }); }
  });

  app.post('/api/admin/invitations', async (req, reply) => {
    const Body = z.object({
      email: z.string().email(),
      role: z.string().min(1).max(64).optional(),
      expires_in_days: z.number().int().min(1).max(30).optional()
    });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    try {
      const r = await createInvitation(req.auth!, parsed.data, req.ip ?? null);
      return r;
    } catch (e: any) { return reply.code(e.statusCode ?? 500).send({ error: e.message }); }
  });

  app.delete('/api/admin/invitations/:id', async (req, reply) => {
    const { id } = req.params as any;
    try { return await revokeInvitation(req.auth!, id, req.ip ?? null); }
    catch (e: any) { return reply.code(e.statusCode ?? 500).send({ error: e.message }); }
  });

  // ---- User management ---------------------------------------------------
  app.get('/api/admin/users', async (req, reply) => {
    if (!req.auth!.permissions.has(PERMS.WORKSPACE_ADMIN)) return reply.code(403).send({ error: 'forbidden' });
    try {
      const users = await adminListUsers(req.auth!);
      return { users };
    } catch (e: any) {
      return reply.code(500).send({ error: e.message });
    }
  });

  app.post('/api/admin/users', async (req, reply) => {
    const Body = z.object({
      email: z.string().email(),
      display_name: z.string().min(1),
      password: z.string().min(12),
      role: z.string().optional()
    });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input', issues: parsed.error.issues });
    const r = await adminCreateUser(req.auth!, parsed.data, req.ip ?? null);
    if (!r.ok) return reply.code(400).send({ error: r.reason });
    return r;
  });

  app.patch('/api/admin/users/:id/status', async (req, reply) => {
    const Body = z.object({ status: z.enum(['active', 'suspended', 'deleted']) });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    const r = await adminSetUserStatus(req.auth!, (req.params as any).id, parsed.data.status, req.ip ?? null);
    if (!r.ok) return reply.code(400).send({ error: r.reason });
    return { ok: true };
  });

  app.post('/api/admin/users/:id/roles', async (req, reply) => {
    const Body = z.object({ role: z.string() });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    const r = await adminGrantRole(req.auth!, (req.params as any).id, parsed.data.role, req.ip ?? null);
    if (!r.ok) return reply.code(400).send({ error: r.reason });
    return { ok: true };
  });

  app.delete('/api/admin/users/:id/roles/:role', async (req, reply) => {
    const { id, role } = req.params as any;
    const r = await adminRevokeRole(req.auth!, id, role, req.ip ?? null);
    if (!r.ok) return reply.code(400).send({ error: r.reason });
    return { ok: true };
  });

  app.post('/api/admin/users/:id/reset-password', async (req, reply) => {
    const Body = z.object({ new_password: z.string().min(12) });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    const r = await adminResetPassword(req.auth!, (req.params as any).id, parsed.data.new_password, req.ip ?? null);
    if (!r.ok) return reply.code(400).send({ error: r.reason });
    return { ok: true };
  });

  // ---- Workspace memberships (multi-company) ----------------------------
  // Add an existing user (by id or email) to the admin's current workspace.
  app.post('/api/admin/users/membership', async (req, reply) => {
    const Body = z.object({
      user_id: z.string().uuid().optional(),
      email: z.string().email().optional()
    }).refine(v => !!(v.user_id || v.email), { message: 'user_id_or_email_required' });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    const r = await adminAddUserToWorkspace(req.auth!, parsed.data, req.ip ?? null);
    if (!r.ok) return reply.code(400).send({ error: r.reason });
    return r;
  });

  // Remove a user from the admin's current workspace (membership only —
  // does not delete the user globally).
  app.delete('/api/admin/users/:id/membership', async (req, reply) => {
    const r = await adminRemoveUserFromWorkspace(req.auth!, (req.params as any).id, req.ip ?? null);
    if (!r.ok) return reply.code(400).send({ error: r.reason });
    return { ok: true };
  });

  // Create a new company (workspace). Requires platform.admin — separate
  // from workspace.admin so a workspace administrator can't unilaterally
  // create new tenants without explicit cross-tenant authority.
  app.post('/api/admin/workspaces', async (req, reply) => {
    if (!req.auth!.permissions.has(PERMS.PLATFORM_ADMIN)) {
      return reply.code(403).send({ error: 'forbidden' });
    }
    const Body = z.object({
      slug: z.string().min(3).max(64),
      display_name: z.string().min(1).max(128),
      brand_primary: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
      brand_secondary: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
      brand_accent: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional()
    });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input', issues: parsed.error.issues });
    const r = await createWorkspace({
      ...parsed.data,
      bootstrap_admin_user_id: req.auth!.user.id,
      actor_user_id: req.auth!.user.id,
      actor_email: req.auth!.user.email,
      actor_ip: req.ip ?? null
    });
    if (!r.ok) return reply.code(400).send({ error: r.reason });
    return { workspace: r.workspace };
  });

  // List every workspace a given user belongs to (admin-scoped: caller must
  // share a workspace with the target).
  app.get('/api/admin/users/:id/workspaces', async (req, reply) => {
    try {
      const workspaces = await adminListUserWorkspaces(req.auth!, (req.params as any).id);
      return { workspaces };
    } catch (e: any) {
      const code = e.message === 'forbidden' ? 403 : e.message === 'user_not_found' ? 404 : 500;
      return reply.code(code).send({ error: e.message });
    }
  });

  app.get('/api/admin/roles', async (req, reply) => {
    if (!req.auth!.permissions.has(PERMS.WORKSPACE_ADMIN)) return reply.code(403).send({ error: 'forbidden' });
    const roles = await listRoles(req.auth!);
    return { roles };
  });

  app.get('/api/admin/permissions', async (req, reply) => {
    if (!req.auth!.permissions.has(PERMS.WORKSPACE_ADMIN)) return reply.code(403).send({ error: 'forbidden' });
    return { permissions: await listKnownPermissions() };
  });

  app.post('/api/admin/roles', async (req, reply) => {
    const Body = z.object({
      name: z.string().min(1).max(64),
      description: z.string().max(512).optional(),
      permissions: z.array(z.string()).default([])
    });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    try { return await createRole(req.auth!, parsed.data); }
    catch (e: any) { return reply.code(e.statusCode ?? 500).send({ error: e.message }); }
  });

  app.patch('/api/admin/roles/:id', async (req, reply) => {
    const { id } = req.params as any;
    const Body = z.object({
      name: z.string().min(1).max(64).optional(),
      description: z.string().max(512).nullable().optional(),
      permissions: z.array(z.string()).optional()
    });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    try { return await updateRole(req.auth!, id, parsed.data); }
    catch (e: any) { return reply.code(e.statusCode ?? 500).send({ error: e.message }); }
  });

  app.delete('/api/admin/roles/:id', async (req, reply) => {
    const { id } = req.params as any;
    try {
      await deleteRole(req.auth!, id);
      return { ok: true };
    } catch (e: any) { return reply.code(e.statusCode ?? 500).send({ error: e.message }); }
  });

  app.patch('/api/admin/workspace', async (req, reply) => {
    // Logo / favicon are stored as base64 data URLs and served unauthenticated
    // to the login page. SVG is deliberately excluded — it can reference
    // external resources (<image href="…">) and would let a tenant fingerprint
    // every visitor who loads their login page.
    //
    // Size budgets are expressed against the encoded data URL length to match
    // the frontend's raw-byte caps: 250KB raw + ~33% base64 overhead + the
    // "data:image/...;base64," prefix ≈ 334_000 chars; favicon 50KB → ≈ 67_000.
    const LogoUrl = z.string()
      .regex(/^data:image\/(png|jpeg|jpg|gif|webp);base64,/, 'logo_must_be_png_jpeg_gif_or_webp')
      .max(334_000, 'logo_too_large');
    const FaviconUrl = z.string()
      .regex(/^data:image\/(png|jpeg|jpg|gif|webp|x-icon|vnd\.microsoft\.icon);base64,/, 'favicon_must_be_png_jpeg_gif_webp_or_ico')
      .max(67_000, 'favicon_too_large');
    const Body = z.object({
      display_name: z.string().min(1).max(128).optional(),
      brand_primary: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
      brand_secondary: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
      brand_accent: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
      classification_default: z.string().max(32).optional(),
      retention_default_days: z.number().int().positive().max(36500).optional(),
      product_name: z.string().max(64).nullable().optional(),
      product_tagline: z.string().max(128).nullable().optional(),
      logo_data_url: LogoUrl.nullable().optional(),
      favicon_data_url: FaviconUrl.nullable().optional(),
      support_email: z.string().email().max(254).nullable().optional(),
      footer_text: z.string().max(512).nullable().optional()
    });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) {
      // Map Zod issues to a small, stable shape — don't leak internal codes/paths.
      const issues = parsed.error.issues.map(i => ({
        field: i.path.join('.') || null,
        message: i.message
      }));
      return reply.code(400).send({ error: 'invalid_input', issues });
    }
    try {
      await updateWorkspace(req.auth!, parsed.data);
      return { ok: true };
    } catch (e: any) { return reply.code(e.statusCode ?? 500).send({ error: e.message }); }
  });

}
