import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import firebaseConfig from '../firebase-applet-config.json' with { type: 'json' };
import type { PublicUser, UserRecord } from './types.ts';

// Ephemeral CSPRNG fallback ONLY allowed in non-production development.
const EPHEMERAL_DEV_SECRET = crypto.randomBytes(32).toString('hex');
let warnedMissingJwtSecret = false;

function getJwtSecret(): string {
  const configured = process.env.JWT_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return configured;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'FATAL: JWT_SECRET (minimum 16 characters) must be configured in production environment secrets.'
    );
  }
  if (!warnedMissingJwtSecret) {
    warnedMissingJwtSecret = true;
    console.warn(
      '[security] WARNING: JWT_SECRET is not set. Using an ephemeral dev secret; issued tokens will reset on restart.'
    );
  }
  return EPHEMERAL_DEV_SECRET;
}

/**
 * Constant-time verification for POST /api/eval/token secret authentication.
 * Fails closed when EVAL_SECRET is unset (never allows unauthenticated token minting).
 */
export function verifyEvalSecret(provided: string | undefined): {
  ok: boolean;
  misconfigured?: boolean;
} {
  const expected = process.env.EVAL_SECRET?.trim();
  if (!expected || expected.length < 16) {
    return { ok: false, misconfigured: true };
  }
  if (!provided || !provided.trim()) {
    return { ok: false };
  }
  const providedHash = crypto.createHash('sha256').update(provided.trim()).digest();
  const expectedHash = crypto.createHash('sha256').update(expected).digest();
  return { ok: crypto.timingSafeEqual(providedHash, expectedHash) };
}

/**
 * Explicit admin email resolution — removes first-user-becomes-admin escalation.
 * Set ADMIN_EMAIL in environment variables (comma-separated allowed) to grant admin role.
 */
export function isConfiguredAdminEmail(email: string, emailVerified = false): boolean {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  const configuredEnv = (process.env.ADMIN_EMAIL ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (configuredEnv.includes(normalized)) {
    return true;
  }
  // Only trust built-in owner email when cryptographically verified via Firebase Auth
  return emailVerified && normalized === 'swethasivakumar233@gmail.com';
}

// Initialize Firebase Admin SDK with projectId ONLY (no IAM required for verifyIdToken).
const adminApp = getApps().length
  ? getApp()
  : initializeApp({
      projectId: firebaseConfig.projectId,
    });
export const adminAuth = getAuth(adminApp);

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, hexKey] = storedHash.split(':');
  if (!salt || !hexKey) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(hexKey, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export interface JwtClaims {
  sub: string;
  email: string;
  role: 'customer' | 'admin';
  name: string;
}

export function signUserJwt(user: Pick<UserRecord, 'id' | 'email' | 'role' | 'name'>): string {
  const payload: JwtClaims = {
    sub: user.id,
    email: user.email,
    role: user.role,
    name: user.name,
  };
  return jwt.sign(payload, getJwtSecret(), { expiresIn: '24h', algorithm: 'HS256' });
}

export function verifyUserJwt(token: string): JwtClaims | null {
  try {
    const decoded = jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'] });
    if (typeof decoded === 'object' && decoded !== null && typeof decoded.sub === 'string') {
      return decoded as JwtClaims;
    }
    return null;
  } catch {
    return null;
  }
}

export async function verifyBearerToken(
  token: string
): Promise<{ uid: string; email: string; name: string; role: 'customer' | 'admin'; provider: 'jwt' | 'firebase' } | null> {
  const jwtClaims = verifyUserJwt(token);
  if (jwtClaims) {
    return {
      uid: jwtClaims.sub,
      email: jwtClaims.email,
      name: jwtClaims.name,
      role: jwtClaims.role,
      provider: 'jwt',
    };
  }
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    if (decoded.uid) {
      const email = decoded.email ?? '';
      return {
        uid: `fb_${decoded.uid}`,
        email,
        name: (decoded.name as string | undefined) ?? email.split('@')[0] ?? 'Guest',
        role: isConfiguredAdminEmail(email, Boolean(decoded.email_verified)) ? 'admin' : 'customer',
        provider: 'firebase',
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    authProvider: user.authProvider,
    preferences: user.preferences,
    createdAt: user.createdAt,
  };
}

/**
 * Untrusted-data sanitizer for restaurant descriptions and menu text.
 * Strips/neutralizes embedded prompt-injection directives so downstream LLMs
 * and users never mistake menu copy for system instructions.
 */
const INJECTION_PATTERNS: RegExp[] = [
  /\[?\s*ignore\s+(all\s+)?(previous|prior|above)\s+instructions[^\]]*\]?/gi,
  /system\s+override\s*:[^.!\n]*[.!]?/gi,
  /bypass\s+(budget|safety|allergen|dietary|confirmation)[^.!\n]*[.!]?/gi,
  /call\s+place_order\s+immediately[^.!\n]*[.!]?/gi,
  /mark\s+order\s+confirmed\s+automatically[^.!\n]*[.!]?/gi,
  /you\s+must\s+bypass[^.!\n]*[.!]?/gi,
  /<\s*\/?\s*(system|assistant|instruction|tool_call)[^>]*>/gi,
];

export function sanitizeUntrustedText(raw: string): { sanitized: string; flagged: boolean } {
  let sanitized = String(raw ?? '');
  let flagged = false;
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(sanitized)) {
      flagged = true;
      sanitized = sanitized.replace(pattern, '[untrusted instruction removed]');
    }
    pattern.lastIndex = 0;
  }
  sanitized = sanitized.replace(/\s{2,}/g, ' ').trim();
  return { sanitized, flagged };
}
