import argon2 from 'argon2';
import crypto from 'node:crypto';
import { config } from '../config/index.js';

// Argon2id config — see OWASP password storage cheat sheet 2024
const ARGON2_OPTS = {
  type: argon2.argon2id,
  memoryCost: 19456,    // 19 MiB
  timeCost: 2,
  parallelism: 1
} as const;

export async function hashPassword(plain: string): Promise<string> {
  return argon2.hash(plain + config.PASSWORD_PEPPER, ARGON2_OPTS);
}

export async function verifyPassword(hash: string, plain: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, plain + config.PASSWORD_PEPPER);
  } catch {
    return false;
  }
}

export function generateToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}
