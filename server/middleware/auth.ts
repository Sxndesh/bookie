import type { NextFunction, Request, Response } from 'express';
import { getAuth } from 'firebase-admin/auth';
import { ADMIN_EMAIL_SET, SERVER_CONFIG } from '../config';
import type { AuthUserContext } from '../data/types';
import { verifySessionToken } from '../utils/session';

declare global {
  namespace Express {
    interface Request {
      user?: AuthUserContext;
      rawBody?: Buffer;
    }
  }
}

type AccountBanChecker = (uid: string) => Promise<boolean>;
let accountBanChecker: AccountBanChecker | null = null;

export function registerAccountBanChecker(checker: AccountBanChecker): void {
  accountBanChecker = checker;
}

function parseLoadTestToken(token: string): AuthUserContext | null {
  if (!token.startsWith('demo:load-')) return null;
  const parts = token.split(':');
  const key = parts[1];
  if (!key || !/^[a-zA-Z0-9._-]{3,64}$/.test(key)) return null;
  return {
    uid: key,
    email: `${key}@bookie.local`,
    emailVerified: true,
    displayName: `Load Tester ${key}`,
    isAdmin: false,
  };
}

export const SESSION_COOKIE_NAME = 'bookie_session';

function parseCookieHeader(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function extractAuthToken(req: Request): { token: string; source: 'bearer' | 'cookie' } | null {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    const bearer = header.slice('Bearer '.length).trim();
    if (bearer) return { token: bearer, source: 'bearer' };
  }
  const cookies = parseCookieHeader(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken) {
    return { token: cookieToken, source: 'cookie' };
  }
  return null;
}

function isCsrfSafeForCookieMutation(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }
  if (req.headers['x-requested-with'] === 'bookie-spa') {
    return true;
  }
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) return true;
    } catch {
      return false;
    }
  }
  return false;
}

async function resolveAuthUser(req: Request): Promise<AuthUserContext | null> {
  const extracted = extractAuthToken(req);
  if (!extracted) return null;

  if (extracted.source === 'cookie' && !isCsrfSafeForCookieMutation(req)) {
    throw new Error('CSRF_REJECTED');
  }

  const { token } = extracted;

  // 1. Verify HMAC-signed bookie session tokens (from Phone/Email login, Google sync, or Admin login)
  const session = verifySessionToken(token);
  if (session) {
    return {
      uid: session.uid,
      email: session.email,
      phone: session.phone,
      emailVerified: true,
      displayName: session.displayName,
      isAdmin: session.isAdmin,
    };
  }

  // 2. Verify Firebase ID token when Firebase Admin SDK is active
  if (SERVER_CONFIG.mode === 'firebase') {
    if (token.startsWith('demo:')) {
      return null;
    }
    const decoded = await getAuth().verifyIdToken(token, true);
    const provider = decoded.firebase?.sign_in_provider;
    if (provider === 'anonymous') {
      throw new Error('ANONYMOUS_DISABLED');
    }
    if (provider === 'password' && !decoded.email_verified) {
      throw new Error('EMAIL_NOT_VERIFIED');
    }
    const email = (decoded.email || '').toLowerCase();
    const isAdmin = decoded.admin === true || ADMIN_EMAIL_SET.has(email);
    return {
      uid: decoded.uid,
      email,
      emailVerified: Boolean(decoded.email_verified),
      displayName: typeof decoded.name === 'string' ? decoded.name : undefined,
      isAdmin,
    };
  }

  // 3. Allow automated load test tokens only in local non-firebase mode
  return parseLoadTestToken(token);
}

export async function optionalAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const user = await resolveAuthUser(req);
    if (user) {
      if (accountBanChecker && (await accountBanChecker(user.uid))) {
        res.status(403).json({ error: 'Account suspended', code: 'ACCOUNT_SUSPENDED' });
        return;
      }
      req.user = user;
    }
  } catch {
    // Ignore optional auth failures
  }
  next();
}

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const user = await resolveAuthUser(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required. Please sign in to bookie.' });
      return;
    }
    if (accountBanChecker && (await accountBanChecker(user.uid))) {
      res.status(403).json({ error: 'Account suspended', code: 'ACCOUNT_SUSPENDED' });
      return;
    }
    req.user = user;
    next();
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === 'CSRF_REJECTED') {
      res.status(403).json({ error: 'Cross-site request rejected. Refresh the page and try again.' });
      return;
    }
    if (msg === 'EMAIL_NOT_VERIFIED') {
      res.status(403).json({ error: 'Please verify your email address before continuing.' });
      return;
    }
    if (msg === 'ANONYMOUS_DISABLED') {
      res.status(403).json({ error: 'Anonymous sign-in is disabled on bookie.' });
      return;
    }
    res.status(401).json({ error: 'Invalid or expired authentication token.' });
  }
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (!req.user.isAdmin) {
    res.status(403).json({ error: 'Admin access required. Sign in with Admin credentials.' });
    return;
  }
  next();
}
