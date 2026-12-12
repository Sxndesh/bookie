import crypto from 'crypto';
import { SESSION_SECRET } from '../config';

const SESSION_PREFIX = 'bsess_v1.';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export interface SessionTokenPayload {
  uid: string;
  email: string;
  phone?: string;
  displayName?: string;
  isAdmin: boolean;
  tv: number;
  exp: number;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derivedHex = crypto.scryptSync(password, salt, 64).toString('hex');
  const a = Buffer.from(derivedHex, 'hex');
  const b = Buffer.from(expectedHex, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function createSessionToken(
  payload: Omit<SessionTokenPayload, 'exp' | 'tv'> & { tv?: number },
  secret: string = SESSION_SECRET
): string {
  const fullPayload: SessionTokenPayload = {
    ...payload,
    tv: typeof payload.tv === 'number' && Number.isInteger(payload.tv) && payload.tv >= 1 ? payload.tv : 1,
    exp: Date.now() + SESSION_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${SESSION_PREFIX}${encoded}.${sig}`;
}

export function verifySessionToken(
  token: string,
  secret: string = SESSION_SECRET
): SessionTokenPayload | null {
  if (!token.startsWith(SESSION_PREFIX)) return null;
  const body = token.slice(SESSION_PREFIX.length);
  const dotIdx = body.lastIndexOf('.');
  if (dotIdx <= 0) return null;

  const encoded = body.slice(0, dotIdx);
  const providedSig = body.slice(dotIdx + 1);
  const expectedSig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');

  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as Partial<SessionTokenPayload>;
    if (!parsed.uid || typeof parsed.exp !== 'number' || parsed.exp <= Date.now()) {
      return null;
    }
    return {
      uid: parsed.uid,
      email: parsed.email || '',
      phone: parsed.phone,
      displayName: parsed.displayName,
      isAdmin: Boolean(parsed.isAdmin),
      tv: typeof parsed.tv === 'number' && Number.isInteger(parsed.tv) && parsed.tv >= 1 ? parsed.tv : 1,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}
