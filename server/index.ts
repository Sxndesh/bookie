import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import express, { type NextFunction, type Request, type Response } from 'express';
import compression from 'compression';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { getAuth } from 'firebase-admin/auth';
import {
  AdminCheckinSchema,
  AdminLoginSchema,
  ConditionPulseSchema,
  CreateGroundSchema,
  CreateIssueSchema,
  DAILY_FREE_HOURS_LIMIT,
  DateISTSchema,
  ForgotPasswordRequestSchema,
  getISTParts,
  getRollingISTDates,
  getTodayIST,
  GoogleAuthSyncSchema,
  HoldBookingSchema,
  LoginSchema,
  MaintenanceToggleSchema,
  RegisterSchema,
  ResendBookingEmailSchema,
  ResetPasswordSchema,
  SandboxConfirmSchema,
  SelectPlaceGroundSchema,
  UpdateGroundSchema,
  UpdateProfileSchema,
  UserBanToggleSchema,
  VerifyPaymentSchema,
  VerifyResetOtpSchema,
  WaitlistJoinSchema,
  type AuthResponse,
  type Booking,
  type ForgotPasswordRequestResponse,
  type Ground,
  type HealthResponse,
  type MeResponse,
  type VerifyResetResponse,
} from '../shared/contracts';
import { ADMIN_EMAIL_SET, isCorsOriginAllowed, SERVER_CONFIG } from './config';
import { createRepository, HttpError } from './data/repository';
import {
  optionalAuth,
  registerAccountBanChecker,
  requireAdmin,
  requireAuth,
  SESSION_COOKIE_NAME,
} from './middleware/auth';
import { adminLockoutManager } from './services/adminLockoutService';
import {
  notifyWaitlistUsers,
  sendBookingConfirmationEmail,
  sendPasswordResetEmail,
} from './services/emailService';
import {
  maskEmailAddress,
  maskPhoneNumber,
  OTP_TTL_MS,
  passwordResetManager,
  RESET_TOKEN_TTL_MS,
} from './services/passwordResetService';
import {
  fetchPlacePhotoStream,
  reverseGeocodeLocation,
  searchNearbySportsGrounds,
  searchSportsGroundsByText,
} from './services/placesService';
import { createPaymentOrder, verifyLiveRazorpayPayment } from './services/razorpayService';
import { dispatchResetOtpSms } from './services/smsService';
import { verifyTurnstileToken } from './services/turnstileService';
import { getWeatherForecastForDate } from './services/weatherService';
import { appCache, CACHE_TTL } from './utils/cache';
import { csvEscape, verifyRazorpayWebhookSignature } from './utils/security';
import { createSessionToken } from './utils/session';

export async function createApp() {
  const app = express();
  const httpServer = http.createServer(app);
  const repo = createRepository();
  registerAccountBanChecker((uid) => repo.isUserBanned(uid));

  // MUST set trust proxy before express-rate-limit
  app.set('trust proxy', 1);

  // Helmet: disable CSP in dev so Vite & AI Studio iframes render cleanly; enforce strict CSP in production
  app.use(
    helmet({
      contentSecurityPolicy: SERVER_CONFIG.isProd
        ? {
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: [
                "'self'",
                'https://apis.google.com',
                'https://maps.googleapis.com',
                'https://maps.gstatic.com',
                'https://challenges.cloudflare.com',
              ],
              styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
              fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
              imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
              connectSrc: [
                "'self'",
                'https://identitytoolkit.googleapis.com',
                'https://securetoken.googleapis.com',
                'https://maps.googleapis.com',
                'https://places.googleapis.com',
                'https://api.open-meteo.com',
                'https://challenges.cloudflare.com',
              ],
              frameSrc: [
                "'self'",
                'https://*.firebaseapp.com',
                'https://accounts.google.com',
                'https://challenges.cloudflare.com',
              ],
              frameAncestors: ["'self'", 'https://aistudio.google.com'],
            },
          }
        : false,
      frameguard: false,
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: SERVER_CONFIG.isProd
        ? { policy: 'same-origin' }
        : { policy: 'cross-origin' },
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    })
  );

  app.use(compression());

  app.use(
    cors((req: Request, cb) => {
      const origin = req.headers.origin;
      const forwardedHost = String(req.headers['x-forwarded-host'] || '')
        .split(',')[0]
        .trim();
      const requestHost = forwardedHost || req.headers.host || undefined;
      const allowed = isCorsOriginAllowed(origin, {
        isProd: SERVER_CONFIG.isProd,
        allowedOrigins: SERVER_CONFIG.allowedOrigins,
        appUrl: SERVER_CONFIG.appUrl,
        requestHost,
      });
      if (!allowed) {
        cb(null, { origin: false, credentials: false });
        return;
      }
      // Reflect only the validated Origin (never wildcard '*') when credentials are enabled
      cb(null, { origin: Boolean(origin), credentials: Boolean(origin) });
    })
  );

  app.use(
    express.json({
      limit: '100kb',
      verify: (req, _res, buf) => {
        (req as Request).rawBody = buf;
      },
    })
  );

  const authRateLimiter = rateLimit({
    windowMs: 60_000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false, ip: false },
    handler: (_req: Request, res: Response) => {
      res.status(429).json({
        error: 'Too many authentication attempts. Please wait a minute and try again.',
      });
    },
  });

  // Strict brute-force protection for password logins (triggers 429 after 5 failed attempts / minute)
  const loginBruteForceLimiter = rateLimit({
    windowMs: 60_000,
    max: 5,
    skipSuccessfulRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false, ip: false },
    handler: (_req: Request, res: Response) => {
      res.status(429).json({
        error: 'Too many failed sign-in attempts. Please wait a minute before trying again.',
        code: 'RATE_LIMITED',
      });
    },
  });

  // Safety-net rate limiter for admin endpoint; primary 5-attempt 15-minute lockout is enforced by adminLockoutManager
  const adminLoginBurstLimiter = rateLimit({
    windowMs: 60_000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false, ip: false },
    handler: (_req: Request, res: Response) => {
      res.status(429).json({
        error: 'Too many admin sign-in requests. Please wait before trying again.',
        code: 'ADMIN_RATE_LIMITED',
      });
    },
  });

  // User-scoped rate limiter registered AFTER requireAuth so distinct concurrent users on shared Wi-Fi do not collide
  const userWriteLimiter = rateLimit({
    windowMs: 60_000,
    max: 15,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req: Request) => req.user?.uid || req.ip || 'anonymous',
    validate: { xForwardedForHeader: false, ip: false, keyGeneratorIpFallback: false },
    handler: (_req: Request, res: Response) => {
      res.status(429).json({
        error: 'Too many requests from this account. Please wait a moment and try again.',
      });
    },
  });

  const setPrivateNoStore = (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  };

  const setSessionCookie = (req: Request, res: Response, token: string) => {
    const isHttps =
      req.secure ||
      String(req.headers['x-forwarded-proto'] || '')
        .toLowerCase()
        .includes('https');
    const maxAgeSec = 7 * 24 * 60 * 60;
    const attrs = [
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
      'Path=/',
      `Max-Age=${maxAgeSec}`,
      'HttpOnly',
      isHttps ? 'SameSite=None' : 'SameSite=Lax',
    ];
    if (isHttps) {
      attrs.push('Secure', 'Partitioned');
    }
    res.setHeader('Set-Cookie', attrs.join('; '));
  };

  const clearSessionCookie = (req: Request, res: Response) => {
    const isHttps =
      req.secure ||
      String(req.headers['x-forwarded-proto'] || '')
        .toLowerCase()
        .includes('https');
    const attrs = [
      `${SESSION_COOKIE_NAME}=`,
      'Path=/',
      'Max-Age=0',
      'HttpOnly',
      isHttps ? 'SameSite=None' : 'SameSite=Lax',
    ];
    if (isHttps) {
      attrs.push('Secure', 'Partitioned');
    }
    res.setHeader('Set-Cookie', attrs.join('; '));
  };

  async function sendTicketEmailIdempotently(
    booking: Booking,
    uid: string
  ): Promise<{ booking: Booking; emailSent: boolean }> {
    if (booking.status !== 'confirmed') {
      return { booking, emailSent: false };
    }
    try {
      const claimed = await repo.claimEmailSend(booking.id);
      if (!claimed) {
        const latest = (await repo.getBookingById(booking.id)) || booking;
        return { booking: latest, emailSent: latest.emailStatus === 'sent' };
      }
      const profile = await repo.getOrCreateUser({
        uid,
        email: booking.userEmail,
        emailVerified: true,
        displayName: booking.userName,
        isAdmin: false,
      });
      const mailResult = await sendBookingConfirmationEmail(booking, profile.preferredLang || 'en');
      const saved = await repo.saveEmailResult(
        booking.id,
        mailResult.emailStatus,
        mailResult.emailHtmlPreview
      );
      return {
        booking: saved || {
          ...booking,
          emailStatus: mailResult.emailStatus,
          emailHtmlPreview: mailResult.emailHtmlPreview,
        },
        emailSent: mailResult.emailSent,
      };
    } catch (err) {
      console.warn('[bookie] Non-fatal email confirmation error:', (err as Error).message);
      return { booking, emailSent: false };
    }
  }

  // Ensure initial seed + rolling 7-day IST slots on boot
  await repo.ensureSeedDataAndRollingSlots();

  // ============================================================================
  // AUTHENTICATION ROUTES (Phone/Email + Password, Google Sync, Admin Gate)
  // ============================================================================

  app.post('/api/auth/register', setPrivateNoStore, authRateLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = RegisterSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration details.' });
        return;
      }
      const turnstile = await verifyTurnstileToken(parsed.data.turnstileToken, req.ip);
      if (!turnstile.ok) {
        res.status(403).json({
          error: turnstile.error || 'Human verification failed.',
          code: 'TURNSTILE_FAILED',
        });
        return;
      }
      const { user, isAdmin } = await repo.registerWithCredentials(parsed.data);
      const token = createSessionToken({
        uid: user.uid,
        email: user.email,
        phone: user.phone,
        displayName: user.fullName,
        isAdmin,
      });
      const payload: AuthResponse = { token, user, isAdmin };
      setSessionCookie(req, res, token);
      res.status(201).json(payload);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/login', setPrivateNoStore, loginBruteForceLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = LoginSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid login details.' });
        return;
      }
      const { user, isAdmin } = await repo.loginWithCredentials(
        parsed.data.identifier,
        parsed.data.password
      );
      const token = createSessionToken({
        uid: user.uid,
        email: user.email,
        phone: user.phone,
        displayName: user.fullName,
        isAdmin,
      });
      const payload: AuthResponse = { token, user, isAdmin };
      setSessionCookie(req, res, token);
      res.json(payload);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/google', setPrivateNoStore, authRateLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = GoogleAuthSyncSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid Google sign-in payload.' });
        return;
      }

      let verifiedInput = parsed.data;
      if (SERVER_CONFIG.mode === 'firebase') {
        if (!parsed.data.idToken) {
          res.status(401).json({ error: 'Verified Firebase ID token is required for Google sign-in.' });
          return;
        }
        try {
          const decoded = await getAuth().verifyIdToken(parsed.data.idToken, true);
          const verifiedEmail = (decoded.email || '').trim().toLowerCase();
          if (!verifiedEmail) {
            res.status(401).json({ error: 'Verified Google email address is required.' });
            return;
          }
          verifiedInput = {
            uid: decoded.uid,
            email: verifiedEmail,
            fullName:
              (typeof decoded.name === 'string' && decoded.name.trim()) ||
              parsed.data.fullName ||
              verifiedEmail.split('@')[0],
            idToken: parsed.data.idToken,
          };
        } catch {
          res.status(401).json({ error: 'Invalid or expired Google sign-in token.' });
          return;
        }
      } else {
        // In non-Firebase local mode, never allow unverified Google sync to claim an admin email
        const normalizedEmail = parsed.data.email.trim().toLowerCase();
        if (ADMIN_EMAIL_SET.has(normalizedEmail) || normalizedEmail === SERVER_CONFIG.defaultAdminEmail) {
          res.status(403).json({
            error: 'Admin accounts require password verification via the Admin Dashboard login.',
          });
          return;
        }
      }

      const { user, isAdmin } = await repo.syncGoogleUser(verifiedInput);
      const effectiveIsAdmin = SERVER_CONFIG.mode === 'firebase' ? isAdmin : false;
      const token = createSessionToken({
        uid: user.uid,
        email: user.email,
        phone: user.phone,
        displayName: user.fullName,
        isAdmin: effectiveIsAdmin,
      });
      const payload: AuthResponse = { token, user, isAdmin: effectiveIsAdmin };
      setSessionCookie(req, res, token);
      res.json(payload);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/admin-login', setPrivateNoStore, adminLoginBurstLimiter, async (req: Request, res: Response, next: NextFunction) => {
    const clientIp = (req.ip || req.socket.remoteAddress || 'unknown').trim();
    const rawEmail =
      typeof (req.body as { email?: unknown })?.email === 'string'
        ? (req.body as { email: string }).email.trim().toLowerCase()
        : '';

    try {
      const preLock = adminLockoutManager.check(clientIp, rawEmail);
      if (preLock.locked) {
        const masked = rawEmail ? maskEmailAddress(rawEmail) : 'unknown';
        await repo
          .recordAdminLog({
            type: 'admin_login_failed',
            actorUid: 'anonymous',
            message: `Blocked locked-out admin login attempt for ${masked} from IP ${clientIp} at ${getISTParts().timestampIST} (retry in ${preLock.retryAfterSec}s)`,
          })
          .catch(() => undefined);
        res.setHeader('Retry-After', String(preLock.retryAfterSec));
        res.status(429).json({
          error: `Too many failed admin sign-in attempts. Locked for 15 minutes (try again in ${Math.ceil(preLock.retryAfterSec / 60)} min).`,
          code: 'ADMIN_LOCKED_OUT',
          retryAfterSec: preLock.retryAfterSec,
        });
        return;
      }

      const parsed = AdminLoginSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid admin credentials.' });
        return;
      }

      try {
        const { user } = await repo.loginAdminWithCredentials(
          parsed.data.email,
          parsed.data.password
        );
        adminLockoutManager.clear(clientIp, parsed.data.email);
        const token = createSessionToken({
          uid: user.uid,
          email: user.email,
          phone: user.phone,
          displayName: user.fullName,
          isAdmin: true,
        });
        const payload: AuthResponse = { token, user, isAdmin: true };
        setSessionCookie(req, res, token);
        res.json(payload);
      } catch (authErr) {
        if (authErr instanceof HttpError && authErr.status === 401) {
          const lockState = adminLockoutManager.recordFailure(clientIp, parsed.data.email);
          const masked = maskEmailAddress(parsed.data.email);
          await repo
            .recordAdminLog({
              type: 'admin_login_failed',
              actorUid: 'anonymous',
              message: `Failed admin login #${lockState.failures} for ${masked} from IP ${clientIp} at ${getISTParts().timestampIST}${lockState.locked ? ' — 15-minute lockout activated' : ''}`,
            })
            .catch(() => undefined);
          if (lockState.locked) {
            res.setHeader('Retry-After', String(lockState.retryAfterSec));
            res.status(429).json({
              error: 'Too many failed admin sign-in attempts. Admin login locked for 15 minutes.',
              code: 'ADMIN_LOCKED_OUT',
              retryAfterSec: lockState.retryAfterSec,
            });
            return;
          }
        }
        throw authErr;
      }
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/logout', setPrivateNoStore, optionalAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.user) {
        await repo.recordUserLogout(req.user);
      }
      clearSessionCookie(req, res);
      res.json({ ok: true, timestampIST: getISTParts().timestampIST });
    } catch (err) {
      next(err);
    }
  });

  // ============================================================================
  // FORGOT PASSWORD ROUTES (Phone SMS OTP + WebOTP Autofill & Email OTP)
  // ============================================================================

  app.post(
    '/api/auth/forgot-password/request',
    setPrivateNoStore,
    authRateLimiter,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = ForgotPasswordRequestSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid recovery request.' });
          return;
        }
        const { channel, identifier } = parsed.data;
        const account = await repo.findAccountByRecoveryChannel(channel, identifier);
        if (!account) {
          res.status(404).json({
            error:
              channel === 'phone'
                ? 'No registered bookie account found for this 10-digit phone number.'
                : 'No registered bookie account found for this email address.',
          });
          return;
        }

        const { challengeId, otp } = passwordResetManager.createChallenge({
          uid: account.uid,
          channel,
          email: account.email,
          phone: account.phone,
          fullName: account.fullName,
        });

        if (channel === 'phone') {
          const sms = await dispatchResetOtpSms(account.phone, otp);
          const maskedDestination = maskPhoneNumber(account.phone);
          const payload: ForgotPasswordRequestResponse = {
            challengeId,
            channel: 'phone',
            maskedDestination,
            deliveryMode: sms.deliveryMode,
            expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
            message:
              sms.deliveryMode === 'sms_gateway'
                ? `We sent a 6-digit SMS verification code to ${maskedDestination}.`
                : `SMS verification code generated for ${maskedDestination}. Use Auto-fill OTP or enter the 6-digit code below.`,
            ...(sms.deliveryMode === 'preview'
              ? { previewOtp: otp, previewSmsBody: sms.smsBody }
              : {}),
          };
          res.json(payload);
          return;
        }

        const mail = await sendPasswordResetEmail({
          recipientEmail: account.email,
          fullName: account.fullName,
          otp,
        });
        const maskedDestination = maskEmailAddress(account.email);
        const payload: ForgotPasswordRequestResponse = {
          challengeId,
          channel: 'email',
          maskedDestination,
          deliveryMode: mail.deliveryMode,
          expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
          message:
            mail.deliveryMode === 'resend' || mail.deliveryMode === 'smtp'
              ? `We sent a 6-digit verification code to ${maskedDestination}.`
              : `Verification code generated for ${maskedDestination}. Enter the 6-digit code below to reset your password.`,
          ...(mail.deliveryMode === 'preview' ? { previewOtp: otp } : {}),
        };
        res.json(payload);
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/auth/forgot-password/verify-otp',
    setPrivateNoStore,
    authRateLimiter,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = VerifyResetOtpSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message || 'Enter a valid 6-digit OTP.' });
          return;
        }
        const verification = passwordResetManager.verifyOtp(parsed.data.challengeId, parsed.data.otp);
        if (!verification.ok) {
          res.status(verification.status).json({ error: verification.error });
          return;
        }
        const payload: VerifyResetResponse = {
          resetToken: verification.resetToken,
          accountLabel:
            verification.record.channel === 'phone'
              ? maskPhoneNumber(verification.record.phone)
              : maskEmailAddress(verification.record.email),
          expiresInSeconds: Math.floor(RESET_TOKEN_TTL_MS / 1000),
        };
        res.json(payload);
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/auth/forgot-password/reset',
    setPrivateNoStore,
    authRateLimiter,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = ResetPasswordSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid password reset request.' });
          return;
        }
        const consumed = passwordResetManager.consumeResetToken(parsed.data.resetToken);
        if (!consumed.ok) {
          res.status(400).json({ error: consumed.error });
          return;
        }
        const user = await repo.resetAccountPassword(consumed.uid, parsed.data.newPassword);
        res.json({
          ok: true,
          message: 'Your password has been updated. You can now sign in with your new password.',
          identifier: user.phone || user.email,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  // ============================================================================
  // GOOGLE MAPS PLATFORM PLACES & GEOCODING PROXY ROUTES (Zero CORS, Zero Key Leak)
  // ============================================================================

  app.get('/api/places/reverse-geocode', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const lat = Number(req.query.lat);
      const lng = Number(req.query.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
        res.status(400).json({ error: 'Valid lat and lng query parameters are required.' });
        return;
      }
      const location = await reverseGeocodeLocation(lat, lng);
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.json({ location });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/places/nearby', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const lat = Number(req.query.lat);
      const lng = Number(req.query.lng);
      const sport = typeof req.query.sport === 'string' ? req.query.sport : '';
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
        res.status(400).json({ error: 'Valid lat and lng coordinates are required.' });
        return;
      }
      const grounds = await searchNearbySportsGrounds(lat, lng, sport);
      res.setHeader('Cache-Control', 'public, max-age=120');
      res.json({ grounds });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/places/search', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      if (q.length < 2) {
        res.json({ grounds: [] });
        return;
      }
      const lat = req.query.lat !== undefined ? Number(req.query.lat) : undefined;
      const lng = req.query.lng !== undefined ? Number(req.query.lng) : undefined;
      const validCoords =
        typeof lat === 'number' &&
        typeof lng === 'number' &&
        Number.isFinite(lat) &&
        Number.isFinite(lng);
      const grounds = await searchSportsGroundsByText(
        q,
        validCoords ? lat : undefined,
        validCoords ? lng : undefined
      );
      res.setHeader('Cache-Control', 'public, max-age=120');
      res.json({ grounds });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/places/photo', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const name = typeof req.query.name === 'string' ? req.query.name : '';
      if (!name) {
        res.status(400).json({ error: 'Missing photo name.' });
        return;
      }
      const photo = await fetchPlacePhotoStream(name);
      if (!photo) {
        res.status(404).end();
        return;
      }
      res.setHeader('Content-Type', photo.contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(photo.buffer);
    } catch (err) {
      next(err);
    }
  });

  app.post(
    '/api/grounds/select-place',
    setPrivateNoStore,
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = SelectPlaceGroundSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid venue payload.' });
          return;
        }
        const ground = await repo.upsertExternalGround(parsed.data);
        appCache.deleteByPrefix('grounds:');
        res.json({ ground });
      } catch (err) {
        next(err);
      }
    }
  );

  // ============================================================================
  // PUBLIC & AUTHENTICATED API ROUTES
  // ============================================================================

  app.get('/api/health', async (_req: Request, res: Response) => {
    const firestoreConnected = await repo.checkConnection().catch(() => false);
    const payload: HealthResponse = {
      status: 'ok',
      mode: SERVER_CONFIG.mode,
      firestoreConnected,
      googleSignInEnabled: SERVER_CONFIG.googleSignInEnabled,
      mailMode: SERVER_CONFIG.mailMode,
      placesEnabled: Boolean(SERVER_CONFIG.googleMapsApiKey),
      persistentSecretsConfigured: SERVER_CONFIG.persistentSecretsConfigured,
      razorpayMode: SERVER_CONFIG.razorpayMode,
      cacheStats: appCache.getStats(),
      timestampIST: getISTParts().timestampIST,
    };
    res.setHeader('Cache-Control', 'no-store');
    res.json(payload);
  });

  app.get('/api/auth/session', setPrivateNoStore, optionalAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.user) {
        res.json({ authenticated: false, me: null });
        return;
      }
      const user = await repo.getOrCreateUser(req.user);
      await repo.touchUserPresence(req.user);
      const todayIST = getTodayIST();
      const dailyFreeHoursUsed = await repo.getDailyFreeHoursUsed(req.user.uid, todayIST);
      const me: MeResponse = {
        user,
        isAdmin: req.user.isAdmin,
        dailyFreeHoursUsed,
        dailyFreeHoursLimit: DAILY_FREE_HOURS_LIMIT,
        mode: SERVER_CONFIG.mode,
        razorpayMode: SERVER_CONFIG.razorpayMode,
        razorpayKeyId: SERVER_CONFIG.razorpayKeyId,
      };
      res.json({ authenticated: true, me });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/me', setPrivateNoStore, requireAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = await repo.getOrCreateUser(req.user!);
      await repo.touchUserPresence(req.user!);
      const todayIST = getTodayIST();
      const dailyFreeHoursUsed = await repo.getDailyFreeHoursUsed(req.user!.uid, todayIST);
      const payload: MeResponse = {
        user,
        isAdmin: req.user!.isAdmin,
        dailyFreeHoursUsed,
        dailyFreeHoursLimit: DAILY_FREE_HOURS_LIMIT,
        mode: SERVER_CONFIG.mode,
        razorpayMode: SERVER_CONFIG.razorpayMode,
        razorpayKeyId: SERVER_CONFIG.razorpayKeyId,
      };
      res.json(payload);
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/users/profile', setPrivateNoStore, requireAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = UpdateProfileSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile data' });
        return;
      }
      const user = await repo.updateUserProfile(req.user!, parsed.data);
      res.json({ user });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/grounds', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const sport = typeof req.query.sport === 'string' ? req.query.sport : '';
      const search = typeof req.query.search === 'string' ? req.query.search : '';
      const cacheKey = `grounds:${sport.toLowerCase()}:${search.trim().toLowerCase()}`;

      let grounds = appCache.get<Ground[]>(cacheKey);
      if (!grounds) {
        await repo.ensureSeedDataAndRollingSlots();
        grounds = await repo.listGrounds({ sport, search });
        appCache.set(cacheKey, grounds, CACHE_TTL.GROUNDS_MS);
      }

      res.setHeader('Cache-Control', 'public, max-age=15, stale-while-revalidate=45');
      res.json({ grounds, timestampIST: getISTParts().timestampIST });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/grounds/:id/slots', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const groundId = String(req.params.id);
      const rawDate = typeof req.query.dateIST === 'string' ? req.query.dateIST : getTodayIST();
      const dateCheck = DateISTSchema.safeParse(rawDate);
      if (!dateCheck.success) {
        res.status(400).json({ error: 'Invalid dateIST format. Use YYYY-MM-DD.' });
        return;
      }
      const dateIST = dateCheck.data;
      const cacheKey = `slots:${groundId}:${dateIST}`;

      let slotData = appCache.get<Awaited<ReturnType<typeof repo.getGroundSlots>>>(cacheKey);
      if (!slotData) {
        slotData = await repo.getGroundSlots(groundId, dateIST);
        appCache.set(cacheKey, slotData, CACHE_TTL.SLOTS_MS);
      }

      const weather = await getWeatherForecastForDate(
        slotData.ground.coordinates.lat,
        slotData.ground.coordinates.lng,
        dateIST
      );

      res.setHeader('Cache-Control', 'public, max-age=10, stale-while-revalidate=20');
      res.json({
        ground: slotData.ground,
        dateIST,
        slots: slotData.slots,
        weather,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post(
    '/api/grounds/:id/condition',
    setPrivateNoStore,
    requireAuth,
    userWriteLimiter,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = ConditionPulseSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid condition pulse status.' });
          return;
        }
        const ground = await repo.updateGroundCondition(
          String(req.params.id),
          parsed.data.status,
          req.user!
        );
        appCache.deleteByPrefix('grounds:');
        appCache.deleteByPrefix(`slots:${ground.id}:`);
        res.json({ ground });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/bookings/hold',
    setPrivateNoStore,
    requireAuth,
    userWriteLimiter,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = HoldBookingSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid booking request.' });
          return;
        }
        const turnstile = await verifyTurnstileToken(parsed.data.turnstileToken, req.ip);
        if (!turnstile.ok) {
          res.status(403).json({
            error: turnstile.error || 'Human verification failed.',
            code: 'TURNSTILE_FAILED',
          });
          return;
        }
        const result = await repo.holdBooking(req.user!, parsed.data, (amountInPaise, bookingId) =>
          createPaymentOrder(amountInPaise, bookingId)
        );
        appCache.delete(`slots:${parsed.data.groundId}:${parsed.data.dateIST}`);
        appCache.deleteByPrefix('open-matches:');

        let booking = result.booking;
        let emailSent = false;
        if (booking.status === 'confirmed') {
          const emailRes = await sendTicketEmailIdempotently(booking, req.user!.uid);
          booking = emailRes.booking;
          emailSent = emailRes.emailSent;
        }

        res.status(200).json({
          emailSent,
          confirmationCode: booking.checkinPin || booking.id,
          booking,
          razorpayOrder: result.razorpayOrder,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/bookings/:id/resend-email',
    setPrivateNoStore,
    requireAuth,
    userWriteLimiter,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = ResendBookingEmailSchema.safeParse(req.body || {});
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message || 'Enter a valid email address.' });
          return;
        }
        const booking = await repo.getBookingById(String(req.params.id));
        if (!booking) {
          res.status(404).json({ error: 'Booking not found.' });
          return;
        }
        if (booking.uid !== req.user!.uid && !req.user!.isAdmin) {
          res.status(403).json({ error: 'Forbidden' });
          return;
        }

        const profile = await repo.getOrCreateUser(req.user!);
        const targetEmail = (parsed.data.recipientEmail || booking.userEmail || '').trim().toLowerCase();
        const mailResult = await sendBookingConfirmationEmail(
          booking,
          profile.preferredLang || 'en',
          targetEmail
        );
        const saved =
          (await repo.saveEmailResult(
            booking.id,
            mailResult.emailStatus,
            mailResult.emailHtmlPreview
          )) || {
            ...booking,
            emailStatus: mailResult.emailStatus,
            emailHtmlPreview: mailResult.emailHtmlPreview,
          };

        res.status(200).json({
          emailSent: mailResult.emailSent,
          booking: saved,
          message: mailResult.emailSent
            ? `Confirmation receipt sent to ${targetEmail}.`
            : 'Email delivery is not configured on this server. Your booking is confirmed — use Copy or Download Receipt below.',
        });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/payments/verify',
    setPrivateNoStore,
    requireAuth,
    userWriteLimiter,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = VerifyPaymentSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payment payload.' });
          return;
        }
        const existing = await repo.getBookingById(parsed.data.bookingId);
        if (!existing) throw new HttpError(404, 'Booking not found', 'BOOKING_NOT_FOUND');
        if (existing.uid !== req.user!.uid && !req.user!.isAdmin) {
          throw new HttpError(403, 'Forbidden', 'FORBIDDEN');
        }
        if (existing.gatewayOrderId && existing.gatewayOrderId !== parsed.data.razorpayOrderId) {
          throw new HttpError(400, 'Order ID does not match booking.', 'ORDER_MISMATCH');
        }

        const verification = await verifyLiveRazorpayPayment({
          orderId: parsed.data.razorpayOrderId,
          paymentId: parsed.data.razorpayPaymentId,
          signature: parsed.data.razorpaySignature,
          expectedAmountInPaise: existing.amountInPaise,
        });
        if (!verification.ok) {
          throw new HttpError(400, verification.reason || 'Payment verification failed', 'PAYMENT_INVALID');
        }

        const finalized = await repo.finalizeConfirmedPayment({
          bookingId: existing.id,
          gatewayPaymentId: parsed.data.razorpayPaymentId,
          gatewayOrderId: parsed.data.razorpayOrderId,
          amountInPaise: existing.amountInPaise,
          method: verification.method || 'razorpay',
          paymentStatus: 'paid',
        });

        appCache.delete(`slots:${finalized.groundId}:${finalized.dateIST}`);
        appCache.deleteByPrefix('open-matches:');
        const { booking, emailSent } = await sendTicketEmailIdempotently(finalized, existing.uid);
        res.status(200).json({
          emailSent,
          confirmationCode: booking.checkinPin || booking.id,
          booking,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/payments/sandbox-confirm',
    setPrivateNoStore,
    requireAuth,
    userWriteLimiter,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = SandboxConfirmSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid bookingId.' });
          return;
        }
        const existing = await repo.getBookingById(parsed.data.bookingId);
        if (!existing) throw new HttpError(404, 'Booking not found', 'BOOKING_NOT_FOUND');
        if (existing.uid !== req.user!.uid && !req.user!.isAdmin) {
          throw new HttpError(403, 'Forbidden', 'FORBIDDEN');
        }

        const finalized = await repo.finalizeConfirmedPayment({
          bookingId: existing.id,
          gatewayPaymentId: `cash_${crypto.randomBytes(6).toString('hex')}`,
          gatewayOrderId: existing.gatewayOrderId || `cash_order_${existing.id}`,
          amountInPaise: existing.amountInPaise,
          method: 'cash_at_ground',
          paymentStatus: 'cash_on_arrival',
        });

        appCache.delete(`slots:${finalized.groundId}:${finalized.dateIST}`);
        appCache.deleteByPrefix('open-matches:');
        const { booking, emailSent } = await sendTicketEmailIdempotently(finalized, existing.uid);
        res.status(200).json({
          emailSent,
          confirmationCode: booking.checkinPin || booking.id,
          booking,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post('/api/payments/webhook', setPrivateNoStore, async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!SERVER_CONFIG.razorpayWebhookSecret) {
        res.status(503).json({ error: 'Webhook secret not configured.' });
        return;
      }
      const signature = String(req.headers['x-razorpay-signature'] || '');
      const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body || {}));
      if (!verifyRazorpayWebhookSignature(rawBody, signature, SERVER_CONFIG.razorpayWebhookSecret)) {
        res.status(400).json({ error: 'Invalid webhook signature.' });
        return;
      }
      res.json({ received: true });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/bookings/mine', setPrivateNoStore, requireAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const bookings = await repo.listUserBookings(req.user!.uid);
      res.json({ bookings });
    } catch (err) {
      next(err);
    }
  });

  app.post(
    '/api/bookings/:id/cancel',
    setPrivateNoStore,
    requireAuth,
    userWriteLimiter,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const { booking, waitlistEmails } = await repo.cancelBooking(
          req.user!,
          String(req.params.id)
        );
        appCache.delete(`slots:${booking.groundId}:${booking.dateIST}`);
        appCache.deleteByPrefix('open-matches:');
        if (waitlistEmails.length > 0) {
          void notifyWaitlistUsers(
            waitlistEmails,
            booking.groundName,
            booking.dateIST,
            booking.startTime
          );
        }
        res.json({ booking, notifiedWaitlistCount: waitlistEmails.length });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/waitlists/join',
    setPrivateNoStore,
    requireAuth,
    userWriteLimiter,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = WaitlistJoinSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid waitlist payload.' });
          return;
        }
        const result = await repo.joinWaitlist(
          req.user!,
          parsed.data.groundId,
          parsed.data.slotId
        );
        appCache.delete(`slots:${parsed.data.groundId}:${parsed.data.slotId.slice(0, 10)}`);
        res.status(201).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  app.get('/api/open-matches', optionalAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const sport = typeof req.query.sport === 'string' ? req.query.sport : '';
      const viewerUid = req.user?.uid;
      const cacheKey = `open-matches:${sport.toLowerCase()}:${viewerUid || 'anon'}`;
      let matches = appCache.get<Awaited<ReturnType<typeof repo.listOpenMatches>>>(cacheKey);
      if (!matches) {
        matches = await repo.listOpenMatches(viewerUid, sport);
        appCache.set(cacheKey, matches, CACHE_TTL.OPEN_MATCHES_MS);
      }
      res.setHeader('Cache-Control', 'private, max-age=10');
      res.json({ openMatches: matches });
    } catch (err) {
      next(err);
    }
  });

  app.post(
    '/api/open-matches/:bookingId/join',
    setPrivateNoStore,
    requireAuth,
    userWriteLimiter,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const openMatch = await repo.joinOpenMatch(req.user!, String(req.params.bookingId));
        appCache.deleteByPrefix('open-matches:');
        res.json({ openMatch });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/issues',
    setPrivateNoStore,
    requireAuth,
    userWriteLimiter,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = CreateIssueSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid issue report.' });
          return;
        }
        const issue = await repo.createIssue(req.user!, parsed.data);
        res.status(201).json({ issue });
      } catch (err) {
        next(err);
      }
    }
  );

  // ============================================================================
  // ADMIN ROUTES (/api/admin/*)
  // ============================================================================

  app.get(
    '/api/admin/overview',
    setPrivateNoStore,
    requireAuth,
    requireAdmin,
    async (_req: Request, res: Response, next: NextFunction) => {
      try {
        const overview = await repo.getAdminOverview();
        res.json(overview);
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/admin/grounds',
    setPrivateNoStore,
    requireAuth,
    requireAdmin,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = CreateGroundSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid ground details.' });
          return;
        }
        const ground = await repo.createGround(req.user!, parsed.data);
        appCache.deleteByPrefix('grounds:');
        res.status(201).json({ ground });
      } catch (err) {
        next(err);
      }
    }
  );

  app.patch(
    '/api/admin/grounds/:id',
    setPrivateNoStore,
    requireAuth,
    requireAdmin,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = UpdateGroundSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid ground update.' });
          return;
        }
        const ground = await repo.updateGround(req.user!, String(req.params.id), parsed.data);
        appCache.deleteByPrefix('grounds:');
        appCache.deleteByPrefix(`slots:${ground.id}:`);
        res.json({ ground });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/admin/slots/maintenance',
    setPrivateNoStore,
    requireAuth,
    requireAdmin,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = MaintenanceToggleSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid maintenance toggle.' });
          return;
        }
        const slot = await repo.toggleSlotMaintenance(
          req.user!,
          parsed.data.groundId,
          parsed.data.slotId,
          parsed.data.maintenance,
          parsed.data.reason
        );
        appCache.delete(`slots:${parsed.data.groundId}:${parsed.data.slotId.slice(0, 10)}`);
        res.json({ slot });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/admin/checkin',
    setPrivateNoStore,
    requireAuth,
    requireAdmin,
    userWriteLimiter,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = AdminCheckinSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid check-in input.' });
          return;
        }
        const booking = await repo.verifyAdminCheckin(req.user!, parsed.data);
        res.json({ booking });
      } catch (err) {
        next(err);
      }
    }
  );

  app.patch(
    '/api/admin/users/:uid/ban',
    setPrivateNoStore,
    requireAuth,
    requireAdmin,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = UserBanToggleSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid account suspension payload.' });
          return;
        }
        const user = await repo.setUserBanStatus(
          req.user!,
          String(req.params.uid),
          parsed.data.isBanned,
          parsed.data.reason
        );
        res.json({ user });
      } catch (err) {
        next(err);
      }
    }
  );

  app.get(
    '/api/admin/export/sdg-csv',
    setPrivateNoStore,
    requireAuth,
    requireAdmin,
    async (_req: Request, res: Response, next: NextFunction) => {
      try {
        const overview = await repo.getAdminOverview();
        const m = overview.sdgMetrics;
        const rows = [
          ['Metric', 'Value', 'UN SDG / NBA Alignment'],
          ['Report Generated (IST)', getISTParts().timestampIST, 'bookie Municipal Sports Registry'],
          ['Confirmed Youth Bookings', m.totalBookings, 'SDG 3 (Good Health & Well-Being)'],
          ['Total Active Play Hours', m.confirmedHours, 'SDG 3 (Physical Activity Access)'],
          ['Free Community Ground Hours (₹0)', m.freeCommunityHours, 'SDG 11 (Inclusive Public Spaces)'],
          ['Active Youth Participants', m.activeYouthCount, 'NBA PO6 (Engineer & Society)'],
          ['Women Priority Slot Bookings', m.womenPriorityBookings, 'SDG 11 (Safe Inclusive Access)'],
          ['Under-18 Free Priority Bookings', m.under18Bookings, 'SDG 3 & 11 (Youth Inclusion)'],
          ['Open Community Matches Hosted', m.openMatchesHosted, 'SDG 11 (Social Cohesion)'],
          ['Estimated Community Calories Burned (kcal)', m.estimatedCaloriesBurned, 'SDG 3 (Preventive Health)'],
          ['Active Public & Local Venues', m.activeVenues, 'SDG 11 (Sustainable Cities)'],
        ];
        const csv = rows.map((row) => row.map(csvEscape).join(',')).join('\n');
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="bookie-sdg3-sdg11-report-${getTodayIST()}.csv"`
        );
        res.send(csv);
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/admin/demo-race-test',
    setPrivateNoStore,
    requireAuth,
    requireAdmin,
    async (_req: Request, res: Response, next: NextFunction) => {
      try {
        const dates = getRollingISTDates(7);
        const testDate = dates[dates.length - 1];
        const groundId = 'ground-indiranagar';
        const { ground, slots } = await repo.getGroundSlots(groundId, testDate);
        const availableSlot = slots.find((s) => s.status === 'available');
        if (!availableSlot) {
          throw new HttpError(409, 'No available test slot left on day +6.', 'NO_SLOT');
        }

        const startAll = performance.now();
        const latencies: number[] = [];
        const outcomes = await Promise.all(
          Array.from({ length: 25 }, async (_, idx) => {
            const t0 = performance.now();
            const uid = `race-user-${Date.now()}-${idx + 1}`;
            try {
              const r = await repo.holdBooking(
                {
                  uid,
                  email: `${uid}@bookie.local`,
                  emailVerified: true,
                  displayName: `Runner ${idx + 1}`,
                  isAdmin: false,
                },
                {
                  groundId,
                  dateIST: testDate,
                  slotIds: [availableSlot.id],
                  sport: ground.sportTypes[0],
                  isOpenMatch: false,
                  maxPlayers: 6,
                  paymentMode: 'cash',
                },
                (amount, bookingId) => createPaymentOrder(amount, bookingId)
              );
              latencies.push(performance.now() - t0);
              return { status: 201 as const, bookingId: r.booking.id, uid };
            } catch (e) {
              latencies.push(performance.now() - t0);
              const code = e instanceof HttpError ? e.status : 500;
              return { status: code, bookingId: null, uid };
            }
          })
        );
        const totalMs = Number((performance.now() - startAll).toFixed(2));
        latencies.sort((a, b) => a - b);
        const p50Ms = Number((latencies[Math.floor(latencies.length * 0.5)] || 0).toFixed(2));
        const p95Ms = Number((latencies[Math.floor(latencies.length * 0.95)] || 0).toFixed(2));
        const winner = outcomes.find((o) => o.status === 201);
        const winnerCount = outcomes.filter((o) => o.status === 201).length;
        const conflictCount = outcomes.filter((o) => o.status === 409).length;

        if (winner?.bookingId) {
          await repo.cancelBooking(
            {
              uid: 'admin-primary-1',
              email: SERVER_CONFIG.defaultAdminEmail,
              emailVerified: true,
              isAdmin: true,
            },
            winner.bookingId
          );
        }
        appCache.delete(`slots:${groundId}:${testDate}`);

        res.json({
          passed: winnerCount === 1 && conflictCount === 24,
          concurrentUsers: 25,
          winnerCount,
          conflictCount,
          otherErrors: 25 - winnerCount - conflictCount,
          p50Ms,
          p95Ms,
          totalMs,
          slotId: availableSlot.id,
          groundName: ground.name,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  // Return JSON 404 for unmatched /api/* paths BEFORE SPA fallback
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    const bodyErr = err as { type?: string; status?: number; statusCode?: number };
    if (bodyErr?.type === 'entity.too.large' || bodyErr?.status === 413 || bodyErr?.statusCode === 413) {
      res.status(413).json({
        error: 'Request payload too large. Maximum allowed body size is 100KB.',
        code: 'PAYLOAD_TOO_LARGE',
      });
      return;
    }
    if (bodyErr?.type === 'entity.parse.failed' || bodyErr?.status === 400 || bodyErr?.statusCode === 400) {
      res.status(400).json({
        error: 'Malformed JSON request body.',
        code: 'INVALID_JSON',
      });
      return;
    }
    console.error('[bookie] Unhandled API error:', err);
    res.status(500).json({ error: 'An unexpected server error occurred.' });
  });

  // ============================================================================
  // SINGLE-PORT FRONTEND SERVING (Vite middleware in dev, dist/ in production)
  // ============================================================================

  if (!SERVER_CONFIG.isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const assetsDir = path.join(distDir, 'assets');
    if (fs.existsSync(assetsDir)) {
      app.use(
        '/assets',
        express.static(assetsDir, {
          immutable: true,
          maxAge: '1y',
        })
      );
    }
    app.use(
      express.static(distDir, {
        index: false,
        maxAge: '1h',
      })
    );
    app.get('*', (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return { app, httpServer };
}

const isMain =
  process.argv[1] &&
  (process.argv[1].endsWith('server/index.ts') || process.argv[1].endsWith('server\\index.ts'));

if (isMain) {
  createApp()
    .then(({ httpServer }) => {
      httpServer.listen(SERVER_CONFIG.port, '0.0.0.0', () => {
        console.log(
          `[bookie] Server listening on http://0.0.0.0:${SERVER_CONFIG.port} (mode=${SERVER_CONFIG.mode}, places=${Boolean(SERVER_CONFIG.googleMapsApiKey)}, mail=${SERVER_CONFIG.mailMode})`
        );
      });
    })
    .catch((err) => {
      console.error('[bookie] Fatal startup error:', err);
      process.exit(1);
    });
}
