import { Server } from 'socket.io';
import type { Server as HttpServer } from 'node:http';
import { resolveSession } from '../services/auth.js';
import { canAccessChannel } from '../services/channels.js';
import { query } from '../db/index.js';
import { logger } from '../lib/logger.js';
import { config } from '../config/index.js';
import { AuthContext } from '../types/index.js';

interface SocketData {
  ctx: AuthContext;
}

export function attachSocketIO(httpServer: HttpServer): Server {
  const corsOrigin = (() => {
    if (config.NODE_ENV !== 'production') return true;
    const list = (config.CORS_ORIGIN || config.PUBLIC_URL)
      .split(',').map(s => s.trim()).filter(Boolean);
    return list.length ? list : true;
  })();
  const io = new Server<any, any, any, SocketData>(httpServer, {
    cors: { origin: corsOrigin, credentials: true },
    path: '/socket.io'
  });

  // Auth middleware
  io.use(async (socket, next) => {
    const token =
      socket.handshake.auth?.token ||
      socket.handshake.headers.authorization?.replace(/^Bearer /, '');
    if (!token) return next(new Error('auth_required'));
    const requestedWs =
      (socket.handshake.auth?.workspace_id as string | undefined) ||
      (socket.handshake.headers['x-workspace-id'] as string | undefined);
    const ctx = await resolveSession(token, requestedWs);
    if (!ctx) return next(new Error('invalid_session'));
    socket.data.ctx = ctx;
    next();
  });

  io.on('connection', (socket) => {
    const ctx = socket.data.ctx;
    socket.join(`user:${ctx.user.id}`);
    socket.join(`workspace:${ctx.workspace.id}`);

    // Presence
    query(`UPDATE users SET presence = 'online', presence_at = now() WHERE id = $1`, [ctx.user.id])
      .catch(err => logger.warn({ err }, 'presence update failed'));
    io.to(`workspace:${ctx.workspace.id}`).emit('presence', { user_id: ctx.user.id, presence: 'online' });

    socket.on('channel:subscribe', async (channel_id: string, ack?: (ok: boolean) => void) => {
      if (!await canAccessChannel(ctx.user.id, channel_id)) {
        ack?.(false);
        return;
      }
      socket.join(`channel:${channel_id}`);
      ack?.(true);
    });

    socket.on('channel:unsubscribe', (channel_id: string) => {
      socket.leave(`channel:${channel_id}`);
    });

    socket.on('typing', async ({ channel_id }: { channel_id: string }) => {
      if (!await canAccessChannel(ctx.user.id, channel_id)) return;
      socket.to(`channel:${channel_id}`).emit('typing', {
        channel_id,
        user_id: ctx.user.id,
        display_name: ctx.user.display_name
      });
    });

    socket.on('presence:set', (status: 'online' | 'away' | 'dnd') => {
      query(`UPDATE users SET presence = $1, presence_at = now() WHERE id = $2`, [status, ctx.user.id])
        .catch(() => {});
      io.to(`workspace:${ctx.workspace.id}`).emit('presence', { user_id: ctx.user.id, presence: status });
    });

    socket.on('disconnect', () => {
      query(`UPDATE users SET presence = 'offline', presence_at = now() WHERE id = $1`, [ctx.user.id])
        .catch(() => {});
      io.to(`workspace:${ctx.workspace.id}`).emit('presence', { user_id: ctx.user.id, presence: 'offline' });
    });
  });

  return io;
}

/** Module-level emitter so services can broadcast events without holding a ref. */
let ioRef: Server | null = null;
export function setIO(io: Server) { ioRef = io; }
export function broadcastChannel(channel_id: string, event: string, payload: any) {
  ioRef?.to(`channel:${channel_id}`).emit(event, payload);
}
export function broadcastUser(user_id: string, event: string, payload: any) {
  ioRef?.to(`user:${user_id}`).emit(event, payload);
}
export function broadcastWorkspace(workspace_id: string, event: string, payload: any) {
  ioRef?.to(`workspace:${workspace_id}`).emit(event, payload);
}
