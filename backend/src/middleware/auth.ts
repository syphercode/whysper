import { FastifyRequest, FastifyReply } from 'fastify';
import { resolveSession } from '../services/auth.js';
import { AuthContext } from '../types/index.js';

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthContext;
  }
}

export async function authPlugin(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const authHeader = req.headers.authorization;
  let token: string | undefined;
  if (authHeader?.startsWith('Bearer ')) {
    token = authHeader.slice(7);
  } else if ((req as any).cookies?.sc_session) {
    token = (req as any).cookies.sc_session;
  }
  if (!token) {
    reply.code(401).send({ error: 'authentication_required' });
    return;
  }
  const requested = (req.headers['x-workspace-id'] as string | undefined) || undefined;
  const ctx = await resolveSession(token, requested);
  if (!ctx) {
    reply.code(401).send({ error: 'invalid_session' });
    return;
  }
  req.auth = ctx;
}

export function requirePerm(...perms: string[]) {
  return async function (req: FastifyRequest, reply: FastifyReply) {
    if (!req.auth) {
      reply.code(401).send({ error: 'authentication_required' });
      return;
    }
    const has = perms.some(p => req.auth!.permissions.has(p));
    if (!has) {
      reply.code(403).send({ error: 'forbidden', missing: perms });
    }
  };
}
