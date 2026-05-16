# Whysper

Self-hosted enterprise chat for compliance-sensitive environments. Built for SyberJet Aerospace; usable anywhere you need messaging that respects classification labels, full audit trails, retention and legal hold, and AI assistance with bounded data exposure.

```
┌─────────────────────────────────────────────────────────────┐
│  Client (React SPA, dark crimson)                            │
│  ─ Cmd-K search · classification banners · huddles · AI      │
└──────────────────────────┬──────────────────────────────────┘
            HTTPS + WSS    │
┌──────────────────────────┴──────────────────────────────────┐
│  nginx (TLS, HSTS, ACME)                                     │
└──────────┬───────────────────┬────────────────┬─────────────┘
           │ /api              │ /socket.io     │ /
           ▼                   ▼                ▼
   ┌───────────────┐   ┌───────────────┐   ┌───────────┐
   │ Fastify API   │   │ Socket.IO     │   │ SPA       │
   │ (Node 20+TS)  │   │ realtime      │   │ static    │
   └──┬────────┬───┘   └──────┬────────┘   └───────────┘
      │        │              │
      │        └──────────────┤
      ▼                       ▼
 ┌───────────┐         ┌─────────────────┐
 │ Postgres  │         │ LiveKit (opt.)  │   ← huddles
 │ + tsvector│         └─────────────────┘
 │ + audit   │
 │ chain     │         ┌─────────────────┐
 └───────────┘         │ Anthropic API   │   ← AI assistant
                       │ (or self-host)  │
                       └─────────────────┘
```

## What's in v1

- **Messaging** — public/private channels, threads, DMs, group DMs, reactions, mentions, edits, soft delete
- **Real-time** — Socket.IO for messages, typing, presence
- **Search** — PostgreSQL full-text (`tsvector`) with permission filtering
- **Auth** — local password + TOTP MFA, session cookies, hooks for SAML/OIDC
- **RBAC** — workspace-scoped roles with permission strings; system roles seeded
- **Classification** — per-channel labels (PUBLIC → SECRET) with UI banners and per-message overrides
- **DLP hooks** — rule engine scans every message; flagged messages are audited; critical content is quarantined
- **Audit** — tamper-evident hash-chained log of security events; `/api/admin/audit/verify` replays the chain
- **Retention** — workspace and per-classification retention policies enforced by a worker
- **Legal hold + eDiscovery** — flag messages exempt from retention; export to JSON/EDRM-XML/mbox
- **AI assistant** — Claude-powered summaries, smart search, draft assist — refuses to operate on channels above a configurable classification ceiling
- **Huddles** — LiveKit-backed audio/video sessions, per channel
- **Integrations** — incoming webhooks (token-auth), outgoing webhooks (HMAC-signed), slash commands

## Quick start on Ubuntu (one command)

```bash
tar xzf syberchat-mvp.tar.gz
cd syberchat
./install.sh
```

`install.sh` installs Docker if missing, generates secrets, builds images, runs migrations, seeds the database, and prints the login URL. Idempotent — safe to re-run. See `./install.sh --help` for flags (`--reset`, `--no-build`, `--bind 0.0.0.0` to expose on the LAN).

## Quick start with Docker (manual)

```bash
cd deploy/docker
cp .env.example .env       # then edit; generate secrets with openssl
docker compose up -d --build
docker compose exec backend npm run migrate
docker compose exec backend npm run seed
```

Default seed creates workspace `syberjet` and admin `brian@syberjet.com` / `ChangeMe!2026` — change immediately or set via env.

Visit `http://localhost:8080` (or behind your nginx).

## Bare-metal install

See `docs/DEPLOY.md` for systemd setup tailored to your Phoenix Xeon box.

## Project layout

```
backend/
  src/
    config/         Env validation
    db/             pg pool + tx helper
    lib/            audit, dlp, markdown, classification, logger, passwords
    middleware/     auth plugin
    routes/         REST endpoints
    services/       business logic
    sockets/        Socket.IO gateway
    types/          shared TS types
    workers/        retention worker
    scripts/        migrate, seed
  migrations/       SQL migrations
  scripts/          backup.sh

frontend/
  src/
    components/     React UI
    pages/          Login + AppShell
    lib/            api, socket, store, classification
    styles/         Tailwind base

deploy/
  docker/           Dockerfiles + compose
  nginx/            reverse proxy config
  systemd/          unit files

docs/
  DEPLOY.md         Phoenix-server deployment guide
  REBUILD.md        Disaster recovery playbook
  CMMC_MAPPING.md   CMMC 2.0 control mapping
```

## Security posture

- Argon2id password hashing with a server-side pepper
- All sessions are server-side; tokens are SHA-256 hashed at rest
- DOMPurify-sanitized markdown output (no XSS via mentions or links)
- Strict CSP-friendly nginx (HSTS, X-Frame-Options DENY, no inline scripts)
- AI requests are blocked above a workspace-configurable classification ceiling
- Audit chain is verifiable by replay; broken hash = detected tampering
- Postgres is bound to the docker network; not exposed to the host
- Backup script is GPG-encrypted before off-site sync

## Next steps for production

This is an MVP; before rolling out, review `docs/REBUILD.md` and consider:

1. Swap the AI service for a self-hosted Llama or vLLM endpoint to lift the classification ceiling (the interface in `services/ai.ts` is the seam).
2. Add a real DLP adapter (Forcepoint / Purview / custom classifier) by implementing the rule shape in `lib/dlp.ts`.
3. Wire SSO (SAML or OIDC) via `@node-saml/passport-saml` / `openid-client` — config keys are already in env schema.
4. Stand up LiveKit on a separate VM with TURN/STUN if huddles cross NATs.
5. Add a hot standby Postgres via streaming replication for HA.
6. CMMC alignment audit — see `docs/CMMC_MAPPING.md`.
