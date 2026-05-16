import 'dotenv/config';
import { z } from 'zod';

const ConfigSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(3001),
  HOST: z.string().default('0.0.0.0'),

  // Database
  DATABASE_URL: z.string().min(1),
  DATABASE_POOL_MAX: z.coerce.number().default(20),

  // Auth
  JWT_SECRET: z.string().min(32),
  SESSION_TTL_HOURS: z.coerce.number().default(24),
  PASSWORD_PEPPER: z.string().min(16),

  // SSO (optional)
  SAML_ENTRY_POINT: z.string().optional(),
  SAML_ISSUER: z.string().optional(),
  SAML_CERT: z.string().optional(),
  OIDC_ISSUER_URL: z.string().optional(),
  OIDC_CLIENT_ID: z.string().optional(),
  OIDC_CLIENT_SECRET: z.string().optional(),

  // Storage
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  STORAGE_LOCAL_PATH: z.string().default('/var/lib/syberchat/files'),
  STORAGE_S3_BUCKET: z.string().optional(),
  STORAGE_S3_REGION: z.string().optional(),

  // AI
  ANTHROPIC_API_KEY: z.string().optional(),
  AI_MODEL: z.string().default('claude-sonnet-4-6'),
  AI_ENABLED: z.coerce.boolean().default(true),
  AI_CLASSIFICATION_CEILING: z.string().default('CONFIDENTIAL'),

  // LiveKit (huddles / voice / video)
  LIVEKIT_URL: z.string().optional(),
  LIVEKIT_API_KEY: z.string().optional(),
  LIVEKIT_API_SECRET: z.string().optional(),

  // Public URL + production networking
  PUBLIC_URL: z.string().default('http://localhost:3001'),
  CORS_ORIGIN: z.string().optional(),     // comma-separated list of allowed origins; defaults to PUBLIC_URL
  COOKIE_SECURE: z.coerce.boolean().default(false),   // set true behind HTTPS reverse proxy
  COOKIE_DOMAIN: z.string().optional(),   // e.g. "uchat.syberjet.com"
  TRUST_PROXY: z.coerce.boolean().default(false),     // honor X-Forwarded-For/Proto when true

  // Web Push (VAPID). Generate with:
  //   npx web-push generate-vapid-keys
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().default('mailto:admin@syberjet.com'),

  // Logging
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error']).default('info')
});

export type Config = z.infer<typeof ConfigSchema>;

const parsed = ConfigSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('❌ Invalid environment configuration:');
  for (const issue of parsed.error.issues) {
    console.error(`  ${issue.path.join('.')}: ${issue.message}`);
  }
  process.exit(1);
}

export const config: Config = parsed.data;
