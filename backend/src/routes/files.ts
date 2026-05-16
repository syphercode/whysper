import { FastifyInstance } from 'fastify';
import multipart from '@fastify/multipart';
import { promises as fs, createReadStream } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { createWriteStream } from 'node:fs';
import { authPlugin } from '../middleware/auth.js';
import { config } from '../config/index.js';
import { audit } from '../lib/audit.js';
import { query } from '../db/index.js';
import { canAccessChannel } from '../services/channels.js';
import { v4 as uuidv4 } from 'uuid';

const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50MB
const ALLOWED_PREFIXES = ['image/', 'video/', 'audio/', 'application/', 'text/'];

interface FileRow {
  id: string;
  workspace_id: string;
  uploader_id: string;
  channel_id: string | null;
  message_id: string | null;
  filename: string;
  mime_type: string | null;
  size_bytes: number | null;
  storage_key: string;
  sha256: string | null;
  classification: string | null;
  dlp_status: string;
  dlp_findings: any;
  key_version: number | null;
  created_at: string;
}

function publicShape(f: FileRow) {
  return {
    id: f.id,
    filename: f.filename,
    mime_type: f.mime_type,
    size_bytes: f.size_bytes,
    classification: f.classification,
    url: `/api/files/${f.id}`,
    created_at: f.created_at,
    uploader_id: f.uploader_id,
    key_version: f.key_version ?? 1
  };
}

export async function fileRoutes(app: FastifyInstance) {
  // Register multipart locally — keeps JSON parsing intact for other routes.
  await app.register(multipart, {
    limits: { fileSize: MAX_FILE_SIZE, files: 1 }
  });

  app.addHook('preHandler', authPlugin);

  app.post('/api/uploads', async (req, reply) => {
    const part = await req.file();
    if (!part) {
      return reply.code(400).send({ error: 'no_file' });
    }

    const mime = part.mimetype || 'application/octet-stream';

    // Optional channel_id passed as a form field — used for permission check &
    // classification. We also use it to decide whether the mime allowlist
    // applies: in E2EE channels the body is opaque ciphertext, so sniffing
    // mime is meaningless; we accept whatever the client sends.
    const channelId = (part.fields as any)?.channel_id?.value as string | undefined;
    let channelIsE2EE = false;
    if (channelId) {
      const acc = await query<{ e2ee_enabled: boolean }>(
        `SELECT c.e2ee_enabled FROM channels c
          LEFT JOIN channel_members cm ON cm.channel_id = c.id AND cm.user_id = $1
         WHERE c.id = $2 AND (c.type = 'public' OR cm.user_id IS NOT NULL)
         LIMIT 1`,
        [req.auth!.user.id, channelId]
      );
      if (acc.rowCount === 0) return reply.code(403).send({ error: 'forbidden' });
      channelIsE2EE = !!acc.rows[0].e2ee_enabled;
    }
    if (!channelIsE2EE && !ALLOWED_PREFIXES.some(p => mime.startsWith(p))) {
      return reply.code(415).send({ error: 'unsupported_media_type', mime });
    }

    const id = uuidv4();
    const workspaceId = req.auth!.workspace.id;
    const dir = path.join(config.STORAGE_LOCAL_PATH, workspaceId);
    await fs.mkdir(dir, { recursive: true });
    const storageKey = path.join(workspaceId, id);
    const absPath = path.join(config.STORAGE_LOCAL_PATH, storageKey);

    // Stream to disk while computing sha256 + size. Reject mid-stream if size exceeds limit.
    const hash = crypto.createHash('sha256');
    let size = 0;
    let truncated = false;
    const tee = part.file;
    tee.on('data', (chunk: Buffer) => {
      size += chunk.length;
      hash.update(chunk);
      if (size > MAX_FILE_SIZE) truncated = true;
    });

    try {
      await pipeline(tee, createWriteStream(absPath));
    } catch (err) {
      // Best-effort cleanup
      try { await fs.unlink(absPath); } catch {}
      return reply.code(500).send({ error: 'upload_failed' });
    }

    if (truncated || part.file.truncated) {
      try { await fs.unlink(absPath); } catch {}
      return reply.code(413).send({ error: 'file_too_large', limit: MAX_FILE_SIZE });
    }

    const sha = hash.digest('hex');

    // Inherit channel classification if provided
    let classification: string | null = null;
    if (channelId) {
      const r = await query<{ classification: string }>(
        'SELECT classification FROM channels WHERE id = $1',
        [channelId]
      );
      classification = r.rows[0]?.classification ?? null;
    }

    // For E2EE attachments, the client tells us which channel-key version it
    // encrypted with. Defaults to 1 for plaintext/legacy uploads.
    const versionRaw = (part.fields as any)?.key_version?.value as string | undefined;
    const keyVersion = (() => {
      const n = Number(versionRaw);
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : 1;
    })();

    const ins = await query<FileRow>(
      `INSERT INTO files
         (id, workspace_id, uploader_id, channel_id, filename, mime_type, size_bytes,
          storage_key, sha256, classification, dlp_status, key_version)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       RETURNING *`,
      [
        id, workspaceId, req.auth!.user.id, channelId ?? null,
        part.filename, mime, size, storageKey, sha, classification, 'clean', keyVersion
      ]
    );

    await audit({
      workspace_id: workspaceId, actor_id: req.auth!.user.id, actor_email: req.auth!.user.email,
      ip: req.ip ?? null, action: 'file.upload', target_type: 'file', target_id: id, outcome: 'success',
      details: { filename: part.filename, mime, size_bytes: size, channel_id: channelId ?? null }
    });

    return publicShape(ins.rows[0]);
  });

  // Stream a stored file. Auth: uploader OR member of the file's channel.
  app.get('/api/files/:id', async (req, reply) => {
    const { id } = req.params as any;
    const r = await query<FileRow>('SELECT * FROM files WHERE id = $1', [id]);
    if (r.rowCount === 0) return reply.code(404).send({ error: 'not_found' });
    const file = r.rows[0];
    if (file.workspace_id !== req.auth!.workspace.id) {
      return reply.code(403).send({ error: 'forbidden' });
    }
    const isUploader = file.uploader_id === req.auth!.user.id;
    let canSee = isUploader
      || (file.channel_id ? await canAccessChannel(req.auth!.user.id, file.channel_id) : false);
    if (!canSee && file.channel_id === null) {
      // Could be an avatar — visible to anyone in the same workspace.
      const av = await query<{ id: string }>(
        `SELECT id FROM users WHERE workspace_id = $1 AND avatar_url = $2 LIMIT 1`,
        [req.auth!.workspace.id, `/api/files/${file.id}`]
      );
      if (av.rowCount > 0) canSee = true;
    }
    if (!canSee) {
      return reply.code(403).send({ error: 'forbidden' });
    }
    if (file.dlp_status === 'quarantined') {
      return reply.code(451).send({ error: 'quarantined' });
    }
    const absPath = path.join(config.STORAGE_LOCAL_PATH, file.storage_key);
    try {
      await fs.access(absPath);
    } catch {
      return reply.code(410).send({ error: 'gone' });
    }
    reply.header('Content-Type', file.mime_type || 'application/octet-stream');
    reply.header('Content-Length', String(file.size_bytes ?? 0));
    // Prefer inline display for images/video; force download for everything else.
    const inline = (file.mime_type || '').startsWith('image/')
                || (file.mime_type || '').startsWith('video/')
                || (file.mime_type || '').startsWith('audio/');
    reply.header(
      'Content-Disposition',
      `${inline ? 'inline' : 'attachment'}; filename="${encodeURIComponent(file.filename)}"`
    );
    return reply.send(createReadStream(absPath));
  });

  // List files uploaded in a channel — used by the Files panel.
  app.get('/api/channels/:channel_id/files', async (req, reply) => {
    const { channel_id } = req.params as any;
    const q = (req.query as any) ?? {};
    const search: string | undefined = q.q ? String(q.q).trim() : undefined;
    const typeFilter: string | undefined = q.type ? String(q.type) : undefined;
    const limit = Math.min(Math.max(Number(q.limit) || 50, 1), 200);
    const before: string | undefined = q.before; // ISO timestamp

    if (!await canAccessChannel(req.auth!.user.id, channel_id)) {
      return reply.code(403).send({ error: 'forbidden' });
    }

    const params: any[] = [channel_id, req.auth!.workspace.id];
    let where = 'f.channel_id = $1 AND f.workspace_id = $2';
    if (search) {
      params.push(`%${search.toLowerCase()}%`);
      where += ` AND lower(f.filename) LIKE $${params.length}`;
    }
    if (typeFilter && typeFilter !== 'all') {
      if (typeFilter === 'image') where += ` AND f.mime_type LIKE 'image/%'`;
      else if (typeFilter === 'video') where += ` AND f.mime_type LIKE 'video/%'`;
      else if (typeFilter === 'audio') where += ` AND f.mime_type LIKE 'audio/%'`;
      else if (typeFilter === 'document') where += ` AND (f.mime_type LIKE 'application/pdf%'
                                                          OR f.mime_type LIKE 'application/msword%'
                                                          OR f.mime_type LIKE 'application/vnd.%'
                                                          OR f.mime_type LIKE 'text/%')`;
      else if (typeFilter === 'other') where += ` AND f.mime_type NOT LIKE 'image/%'
                                                      AND f.mime_type NOT LIKE 'video/%'
                                                      AND f.mime_type NOT LIKE 'audio/%'`;
    }
    if (before) {
      params.push(before);
      where += ` AND f.created_at < $${params.length}`;
    }
    params.push(limit);

    const r = await query<FileRow>(
      `SELECT f.* FROM files f
        WHERE ${where}
        ORDER BY f.created_at DESC
        LIMIT $${params.length}`,
      params
    );

    return {
      files: r.rows.map(publicShape),
      next_before: r.rows.length === limit ? r.rows[r.rows.length - 1].created_at : null
    };
  });

  // Workspace-wide files: only those the caller can reach (public channels +
  // private/DM channels they're a member of). Supports the same filters as the
  // per-channel list, with optional channel_id and uploader_id.
  app.get('/api/files', async (req, reply) => {
    const q = (req.query as any) ?? {};
    const search: string | undefined = q.q ? String(q.q).trim() : undefined;
    const typeFilter: string | undefined = q.type ? String(q.type) : undefined;
    const channelFilter: string | undefined = q.channel_id ? String(q.channel_id) : undefined;
    const uploaderFilter: string | undefined = q.user_id ? String(q.user_id) : undefined;
    const limit = Math.min(Math.max(Number(q.limit) || 50, 1), 200);
    const before: string | undefined = q.before;

    const params: any[] = [req.auth!.user.id, req.auth!.workspace.id];
    let where = `f.workspace_id = $2
       AND f.channel_id IS NOT NULL
       AND EXISTS (
         SELECT 1 FROM channels c
           LEFT JOIN channel_members cm ON cm.channel_id = c.id AND cm.user_id = $1
          WHERE c.id = f.channel_id
            AND (c.type = 'public' OR cm.user_id IS NOT NULL)
       )`;
    if (search) {
      params.push(`%${search.toLowerCase()}%`);
      where += ` AND lower(f.filename) LIKE $${params.length}`;
    }
    if (typeFilter && typeFilter !== 'all') {
      if (typeFilter === 'image')         where += ` AND f.mime_type LIKE 'image/%'`;
      else if (typeFilter === 'video')    where += ` AND f.mime_type LIKE 'video/%'`;
      else if (typeFilter === 'audio')    where += ` AND f.mime_type LIKE 'audio/%'`;
      else if (typeFilter === 'document') where += ` AND (f.mime_type LIKE 'application/pdf%'
                                                          OR f.mime_type LIKE 'application/msword%'
                                                          OR f.mime_type LIKE 'application/vnd.%'
                                                          OR f.mime_type LIKE 'text/%')`;
      else if (typeFilter === 'other')    where += ` AND f.mime_type NOT LIKE 'image/%'
                                                       AND f.mime_type NOT LIKE 'video/%'
                                                       AND f.mime_type NOT LIKE 'audio/%'`;
    }
    if (channelFilter) {
      params.push(channelFilter);
      where += ` AND f.channel_id = $${params.length}`;
    }
    if (uploaderFilter) {
      params.push(uploaderFilter);
      where += ` AND f.uploader_id = $${params.length}`;
    }
    if (before) {
      params.push(before);
      where += ` AND f.created_at < $${params.length}`;
    }
    params.push(limit);

    const r = await query<FileRow & { channel_id: string }>(
      `SELECT f.* FROM files f
        WHERE ${where}
        ORDER BY f.created_at DESC
        LIMIT $${params.length}`,
      params
    );

    return {
      files: r.rows.map(f => ({ ...publicShape(f), channel_id: f.channel_id })),
      next_before: r.rows.length === limit ? r.rows[r.rows.length - 1].created_at : null
    };
  });

  // Avatar upload. Reuses the files table but always sets users.avatar_url to
  // /api/files/:id so it's served through the same auth-gated path.
  app.post('/api/me/avatar', async (req, reply) => {
    const part = await req.file();
    if (!part) return reply.code(400).send({ error: 'no_file' });
    const mime = part.mimetype || 'application/octet-stream';
    if (!mime.startsWith('image/')) {
      return reply.code(415).send({ error: 'image_required', mime });
    }
    const id = uuidv4();
    const workspaceId = req.auth!.workspace.id;
    const dir = path.join(config.STORAGE_LOCAL_PATH, workspaceId);
    await fs.mkdir(dir, { recursive: true });
    const storageKey = path.join(workspaceId, id);
    const absPath = path.join(config.STORAGE_LOCAL_PATH, storageKey);

    const hash = crypto.createHash('sha256');
    let size = 0;
    let truncated = false;
    const tee = part.file;
    tee.on('data', (chunk: Buffer) => {
      size += chunk.length;
      hash.update(chunk);
      if (size > MAX_FILE_SIZE) truncated = true;
    });
    try {
      await pipeline(tee, createWriteStream(absPath));
    } catch {
      try { await fs.unlink(absPath); } catch {}
      return reply.code(500).send({ error: 'upload_failed' });
    }
    if (truncated || part.file.truncated) {
      try { await fs.unlink(absPath); } catch {}
      return reply.code(413).send({ error: 'file_too_large', limit: MAX_FILE_SIZE });
    }
    const sha = hash.digest('hex');

    await query(
      `INSERT INTO files
         (id, workspace_id, uploader_id, channel_id, filename, mime_type, size_bytes,
          storage_key, sha256, classification, dlp_status, key_version)
       VALUES ($1,$2,$3,NULL,$4,$5,$6,$7,$8,NULL,'clean',1)`,
      [id, workspaceId, req.auth!.user.id, part.filename, mime, size, storageKey, sha]
    );
    const url = `/api/files/${id}`;
    await query(`UPDATE users SET avatar_url = $1, updated_at = now() WHERE id = $2`,
      [url, req.auth!.user.id]);
    await audit({
      workspace_id: workspaceId, actor_id: req.auth!.user.id, actor_email: req.auth!.user.email,
      ip: req.ip ?? null, action: 'user.avatar.update', target_type: 'user', target_id: req.auth!.user.id,
      outcome: 'success', details: { file_id: id, size_bytes: size, mime }
    });
    return { ok: true, avatar_url: url };
  });

  app.delete('/api/me/avatar', async (req) => {
    await query(`UPDATE users SET avatar_url = NULL, updated_at = now() WHERE id = $1`, [req.auth!.user.id]);
    return { ok: true };
  });

  app.get('/api/files/:id/meta', async (req, reply) => {
    const { id } = req.params as any;
    const r = await query<FileRow>('SELECT * FROM files WHERE id = $1', [id]);
    if (r.rowCount === 0) return reply.code(404).send({ error: 'not_found' });
    const file = r.rows[0];
    if (file.workspace_id !== req.auth!.workspace.id) {
      return reply.code(403).send({ error: 'forbidden' });
    }
    return publicShape(file);
  });
}
