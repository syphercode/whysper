import Fastify from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import { config } from './config/index.js';
import { logger } from './lib/logger.js';
import { authRoutes } from './routes/auth.js';
import { channelRoutes } from './routes/channels.js';
import { messageRoutes } from './routes/messages.js';
import { fileRoutes } from './routes/files.js';
import { aiRoutes, huddleRoutes, integrationRoutes, adminRoutes } from './routes/extras.js';
import { meetingRoutes } from './routes/meetings.js';
import { attachSocketIO, setIO } from './sockets/index.js';
import { startMeetingReminderWorker } from './workers/meeting_reminders.js';

async function buildApp() {
  const app = Fastify({
    logger,
    trustProxy: config.TRUST_PROXY,
    bodyLimit: 50 * 1024 * 1024
  });

  await app.register(helmet, {
    contentSecurityPolicy: false,
    // nginx sets HSTS at the edge — disable here to avoid duplicate header
    strictTransportSecurity: false
  });

  // CORS: in production, only allow PUBLIC_URL / CORS_ORIGIN; in dev, reflect.
  const corsOrigin = (() => {
    if (config.NODE_ENV !== 'production') return true;
    const list = (config.CORS_ORIGIN || config.PUBLIC_URL)
      .split(',').map(s => s.trim()).filter(Boolean);
    return list.length ? list : true;
  })();
  await app.register(cors, { origin: corsOrigin, credentials: true });

  await app.register(cookie, { secret: config.JWT_SECRET });
  await app.register(rateLimit, { max: 600, timeWindow: '1 minute' });

  // Health
  app.get('/api/health',  async () => ({ ok: true, ts: new Date().toISOString() }));
  app.get('/api/healthz', async () => ({ ok: true, ts: new Date().toISOString() }));

  await app.register(authRoutes);
  await app.register(channelRoutes);
  await app.register(messageRoutes);
  // fileRoutes registers @fastify/multipart locally — must be encapsulated, hence its own register call.
  await app.register(fileRoutes);
  await app.register(aiRoutes);
  await app.register(huddleRoutes);
  await app.register(meetingRoutes);
  await app.register(integrationRoutes);
  await app.register(adminRoutes);

  return app;
}

async function main() {
  const app = await buildApp();
  await app.listen({ port: config.PORT, host: config.HOST });
  const io = attachSocketIO(app.server);
  setIO(io);
  startMeetingReminderWorker();
  logger.info({ port: config.PORT, env: config.NODE_ENV }, 'Whysper backend listening');
}

main().catch(err => {
  logger.fatal({ err }, 'startup failed');
  process.exit(1);
});
