import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export interface ParsedServiceAccount {
  type: 'service_account';
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

export interface ParsedAdcCredential {
  type: 'adc';
  projectId: string | null;
}

export type FirebaseAdminCredentialConfig = ParsedServiceAccount | ParsedAdcCredential;

interface AppletFirebaseConfig {
  projectId?: string;
  apiKey?: string;
  authDomain?: string;
  appId?: string;
  firestoreDatabaseId?: string;
}

function loadAppletFirebaseConfig(): AppletFirebaseConfig | null {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return null;
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw) as AppletFirebaseConfig;
    if (
      parsed.projectId === 'remixed-project-id' ||
      parsed.firestoreDatabaseId === 'remixed-firestore-database-id'
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function normalizePrivateKey(rawKey: string): string {
  let key = rawKey.trim();
  if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
    key = key.slice(1, -1);
  }
  return key.replace(/\\n/g, '\n');
}

/**
 * Pure parser for Firebase Admin credentials from environment variables.
 * Supports:
 *   1. FIREBASE_SERVICE_ACCOUNT_JSON (raw JSON or Base64-encoded JSON)
 *   2. Individual env vars: FIREBASE_PROJECT_ID + FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY
 *   3. GOOGLE_APPLICATION_CREDENTIALS (GCP Application Default Credentials file)
 */
export function parseFirebaseAdminCredentialFromEnv(
  env: Record<string, string | undefined>
): FirebaseAdminCredentialConfig | null {
  const rawJsonOrBase64 = env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (rawJsonOrBase64) {
    try {
      let jsonStr = rawJsonOrBase64;
      if (!jsonStr.startsWith('{')) {
        jsonStr = Buffer.from(rawJsonOrBase64, 'base64').toString('utf8').trim();
      }
      const parsed = JSON.parse(jsonStr) as {
        project_id?: string;
        projectId?: string;
        client_email?: string;
        clientEmail?: string;
        private_key?: string;
        privateKey?: string;
      };
      const projectId = (parsed.project_id || parsed.projectId || env.FIREBASE_PROJECT_ID || '').trim();
      const clientEmail = (parsed.client_email || parsed.clientEmail || '').trim();
      const rawPrivateKey = (parsed.private_key || parsed.privateKey || '').trim();
      if (projectId && clientEmail && rawPrivateKey) {
        return {
          type: 'service_account',
          projectId,
          clientEmail,
          privateKey: normalizePrivateKey(rawPrivateKey),
        };
      }
      console.error(
        '[bookie] FIREBASE_SERVICE_ACCOUNT_JSON is missing required fields (project_id, client_email, private_key).'
      );
    } catch (err) {
      console.error(
        '[bookie] Failed to parse FIREBASE_SERVICE_ACCOUNT_JSON (expected raw JSON or Base64-encoded JSON):',
        (err as Error).message
      );
    }
  }

  const projectId = env.FIREBASE_PROJECT_ID?.trim() || '';
  const clientEmail = env.FIREBASE_CLIENT_EMAIL?.trim() || '';
  const rawPrivateKey = env.FIREBASE_PRIVATE_KEY?.trim() || '';
  if (projectId && clientEmail && rawPrivateKey) {
    return {
      type: 'service_account',
      projectId,
      clientEmail,
      privateKey: normalizePrivateKey(rawPrivateKey),
    };
  }

  const gacPath = env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
  if (gacPath) {
    return {
      type: 'adc',
      projectId: projectId || env.VITE_FIREBASE_PROJECT_ID?.trim() || null,
    };
  }

  return null;
}

export function resolveAppModeFromEnv(
  env: Record<string, string | undefined>
): 'firebase' | 'demo' {
  // Firestore Mode activates whenever valid Firebase Admin credentials are provided,
  // independent of whether VITE_FIREBASE_API_KEY is configured.
  return parseFirebaseAdminCredentialFromEnv(env) ? 'firebase' : 'demo';
}

export function resolveMailConfigFromEnv(env: Record<string, string | undefined>): {
  mailMode: 'resend' | 'smtp' | 'preview';
  resendApiKey: string | null;
  emailFrom: string;
  gmailUser: string | null;
  gmailAppPassword: string | null;
  smtpHost: string | null;
  smtpPort: number | null;
  smtpUser: string | null;
  smtpPass: string | null;
} {
  const resendApiKey = env.RESEND_API_KEY?.trim() || null;
  const gmailUser = env.GMAIL_USER?.trim() || null;
  const gmailAppPassword = env.GMAIL_APP_PASSWORD?.trim() || null;
  const hasGmailSmtp = Boolean(gmailUser && gmailAppPassword);

  const explicitSmtpHost = env.SMTP_HOST?.trim() || null;
  const explicitSmtpPort = Number(env.SMTP_PORT || 0) || null;
  const explicitSmtpUser = env.SMTP_USER?.trim() || null;
  const explicitSmtpPass = env.SMTP_PASS?.trim() || null;
  const hasExplicitSmtp = Boolean(
    explicitSmtpHost && explicitSmtpPort && explicitSmtpUser && explicitSmtpPass
  );

  const smtpHost = hasExplicitSmtp ? explicitSmtpHost : hasGmailSmtp ? 'smtp.gmail.com' : null;
  const smtpPort = hasExplicitSmtp ? explicitSmtpPort : hasGmailSmtp ? 465 : null;
  const smtpUser = hasExplicitSmtp ? explicitSmtpUser : hasGmailSmtp ? gmailUser : null;
  const smtpPass = hasExplicitSmtp ? explicitSmtpPass : hasGmailSmtp ? gmailAppPassword : null;

  const emailFrom =
    env.EMAIL_FROM?.trim() ||
    (smtpUser ? `bookie Sports <${smtpUser}>` : 'bookie <onboarding@resend.dev>');

  const mailMode: 'resend' | 'smtp' | 'preview' = resendApiKey
    ? 'resend'
    : smtpHost && smtpPort && smtpUser && smtpPass
      ? 'smtp'
      : 'preview';

  return {
    mailMode,
    resendApiKey,
    emailFrom,
    gmailUser,
    gmailAppPassword,
    smtpHost,
    smtpPort,
    smtpUser,
    smtpPass,
  };
}

export function parseAllowedOrigins(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((item) => item.trim().replace(/\/+$/, ''))
    .filter((item) => item.length > 0 && item !== '*');
}

export function isCorsOriginAllowed(
  origin: string | undefined,
  opts: {
    isProd: boolean;
    allowedOrigins: readonly string[];
    appUrl: string;
    requestHost?: string;
  }
): boolean {
  if (!origin) return true;
  const normalized = origin.trim().replace(/\/+$/, '');
  if (!normalized || normalized === '*' || normalized === 'null') return false;

  if (opts.isProd) {
    if (opts.allowedOrigins.length > 0) {
      return opts.allowedOrigins.includes(normalized);
    }
    // Default strictly to same-origin when ALLOWED_ORIGINS is unset in production
    if (opts.requestHost) {
      try {
        return new URL(normalized).host.toLowerCase() === opts.requestHost.trim().toLowerCase();
      } catch {
        return false;
      }
    }
    const normalizedAppUrl = opts.appUrl.trim().replace(/\/+$/, '');
    return Boolean(normalizedAppUrl && normalized === normalizedAppUrl);
  }

  // Non-production convenience: localhost, 127.0.0.1, preview .run.app, APP_URL, and ALLOWED_ORIGINS
  if (
    normalized.startsWith('http://localhost:') ||
    normalized.startsWith('http://127.0.0.1:') ||
    normalized === opts.appUrl.trim().replace(/\/+$/, '') ||
    opts.allowedOrigins.includes(normalized)
  ) {
    return true;
  }
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol === 'https:' && parsed.hostname.endsWith('.run.app')) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export const DEFAULT_DEMO_ADMIN_PASSWORD = 'SanSandesh123';
export const MIN_PRODUCTION_SECRET_LENGTH = 32;
export const MIN_PRODUCTION_ADMIN_PASSWORD_LENGTH = 12;

const KNOWN_WEAK_SECRETS = new Set([
  '',
  'changeme',
  'secret',
  'default',
  'dev-secret',
  'bookie-dev-secret',
  'your-secret-here',
  'replace-me',
  '00000000000000000000000000000000',
]);

const KNOWN_WEAK_ADMIN_PASSWORDS = new Set([
  '',
  DEFAULT_DEMO_ADMIN_PASSWORD.toLowerCase(),
  'admin',
  'admin123',
  'admin1234567',
  'password',
  'password1234',
  '123456',
  '12345678',
  '123456789012',
  'bookie123',
  'bookieadmin123',
  'changeme1234',
]);

export function isWeakSecretValue(value: string | undefined | null): boolean {
  const trimmed = (value || '').trim();
  if (trimmed.length < MIN_PRODUCTION_SECRET_LENGTH) return true;
  if (KNOWN_WEAK_SECRETS.has(trimmed.toLowerCase())) return true;
  // Reject trivial single-character repeated strings (e.g. "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")
  if (new Set(trimmed).size < 6) return true;
  return false;
}

export function isWeakAdminPassword(value: string | undefined | null): boolean {
  const trimmed = (value || '').trim();
  if (trimmed.length < MIN_PRODUCTION_ADMIN_PASSWORD_LENGTH) return true;
  if (KNOWN_WEAK_ADMIN_PASSWORDS.has(trimmed.toLowerCase())) return true;
  return false;
}

export interface ProductionSecurityValidationResult {
  ok: boolean;
  enforced: boolean;
  errors: string[];
}

/**
 * Validates that production or Firebase-backed deployments never run with
 * missing, short (<32 chars), or default fallback secrets / admin passwords.
 */
export function validateProductionSecurityConfig(
  env: Record<string, string | undefined>
): ProductionSecurityValidationResult {
  const isProd = env.NODE_ENV === 'production';
  const mode = resolveAppModeFromEnv(env);
  const enforced = isProd || mode === 'firebase';
  if (!enforced) {
    return { ok: true, enforced: false, errors: [] };
  }

  const errors: string[] = [];
  if (isWeakSecretValue(env.SESSION_SECRET)) {
    errors.push(
      `SESSION_SECRET must be set to a strong secret of at least ${MIN_PRODUCTION_SECRET_LENGTH} characters.`
    );
  }
  if (isWeakSecretValue(env.QR_HMAC_SECRET)) {
    errors.push(
      `QR_HMAC_SECRET must be set to a strong secret of at least ${MIN_PRODUCTION_SECRET_LENGTH} characters.`
    );
  }
  if (isWeakAdminPassword(env.ADMIN_PASSWORD)) {
    errors.push(
      `ADMIN_PASSWORD must be explicitly configured (${MIN_PRODUCTION_ADMIN_PASSWORD_LENGTH}+ characters) and cannot use the demo default password.`
    );
  }

  return { ok: errors.length === 0, enforced: true, errors };
}

const appletFirebaseConfig = loadAppletFirebaseConfig();
export const FIREBASE_ADMIN_CREDENTIAL = parseFirebaseAdminCredentialFromEnv(process.env);
export const APP_MODE: 'firebase' | 'demo' = FIREBASE_ADMIN_CREDENTIAL ? 'firebase' : 'demo';

const hasRazorpayId = Boolean(process.env.RAZORPAY_KEY_ID?.trim());
const hasRazorpaySecret = Boolean(process.env.RAZORPAY_KEY_SECRET?.trim());
export const RAZORPAY_MODE: 'live' | 'sandbox' =
  hasRazorpayId && hasRazorpaySecret ? 'live' : 'sandbox';

const mailConfig = resolveMailConfigFromEnv(process.env);
export const MAIL_MODE = mailConfig.mailMode;

const isProductionRuntime = process.env.NODE_ENV === 'production';
export const PRODUCTION_SECURITY_VALIDATION = validateProductionSecurityConfig(process.env);

if (isProductionRuntime && !PRODUCTION_SECURITY_VALIDATION.ok) {
  console.warn(
    `[bookie] Security warning (production mode): ${PRODUCTION_SECURITY_VALIDATION.errors.join(' ')} Falling back to ephemeral runtime secrets where unset; configure SESSION_SECRET, QR_HMAC_SECRET, and ADMIN_PASSWORD in environment secrets for persistent production deployments.`
  );
} else if (!isProductionRuntime && APP_MODE === 'firebase' && !PRODUCTION_SECURITY_VALIDATION.ok) {
  console.warn(
    `[bookie] Security warning (Firebase mode): ${PRODUCTION_SECURITY_VALIDATION.errors.join(' ')}`
  );
}

// Persistent secrets for session tokens and Gate QR HMAC-SHA256 signatures
const configuredSessionSecret = process.env.SESSION_SECRET?.trim() || null;
const configuredQrSecret = process.env.QR_HMAC_SECRET?.trim() || null;
const fallbackRuntimeSecret = crypto.randomBytes(32).toString('hex');

export const QR_HMAC_SECRET: string =
  configuredQrSecret || configuredSessionSecret || fallbackRuntimeSecret;
export const SESSION_SECRET: string =
  configuredSessionSecret || configuredQrSecret || fallbackRuntimeSecret;
export const PERSISTENT_SECRETS_CONFIGURED = Boolean(
  configuredSessionSecret &&
    configuredQrSecret &&
    !isWeakSecretValue(configuredSessionSecret) &&
    !isWeakSecretValue(configuredQrSecret)
);

const rawAdminEmails = (
  process.env.ADMIN_EMAILS ||
  process.env.ADMIN_EMAIL ||
  'sanxsandesh@gmail.com'
)
  .split(',')
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);

export const ADMIN_EMAIL_SET = new Set<string>(rawAdminEmails);

const resolvedFirebaseProjectId =
  (FIREBASE_ADMIN_CREDENTIAL?.projectId || '').trim() ||
  process.env.FIREBASE_PROJECT_ID?.trim() ||
  process.env.VITE_FIREBASE_PROJECT_ID?.trim() ||
  appletFirebaseConfig?.projectId?.trim() ||
  null;

const resolvedFirebaseDatabaseId =
  process.env.FIREBASE_DATABASE_ID?.trim() ||
  appletFirebaseConfig?.firestoreDatabaseId?.trim() ||
  null;

const googleSignInEnabled = Boolean(
  process.env.VITE_FIREBASE_API_KEY?.trim() || appletFirebaseConfig?.apiKey?.trim()
);

// In production or Firebase mode, never accept the hardcoded demo admin password fallback
const configuredAdminPassword = process.env.ADMIN_PASSWORD?.trim() || null;
const resolvedAdminPassword: string | null =
  isProductionRuntime || APP_MODE === 'firebase'
    ? configuredAdminPassword && !isWeakAdminPassword(configuredAdminPassword)
      ? configuredAdminPassword
      : null
    : configuredAdminPassword || DEFAULT_DEMO_ADMIN_PASSWORD;

const parsedAllowedOrigins = parseAllowedOrigins(process.env.ALLOWED_ORIGINS);
const turnstileSecretKey = process.env.TURNSTILE_SECRET_KEY?.trim() || null;
const turnstileSiteKey = process.env.VITE_TURNSTILE_SITE_KEY?.trim() || null;
const turnstileEnabled = Boolean(turnstileSecretKey && turnstileSiteKey);

export const SERVER_CONFIG = {
  port: Number(process.env.PORT) || 3000,
  isProd: isProductionRuntime,
  appUrl: process.env.APP_URL || 'http://localhost:3000',
  allowedOrigins: parsedAllowedOrigins,
  turnstileSecretKey,
  turnstileSiteKey,
  turnstileEnabled,
  mode: APP_MODE,
  razorpayMode: RAZORPAY_MODE,
  razorpayKeyId: process.env.RAZORPAY_KEY_ID?.trim() || null,
  razorpayKeySecret: process.env.RAZORPAY_KEY_SECRET?.trim() || null,
  razorpayWebhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET?.trim() || null,
  mailMode: MAIL_MODE,
  resendApiKey: mailConfig.resendApiKey,
  emailFrom: mailConfig.emailFrom,
  gmailUser: mailConfig.gmailUser,
  gmailAppPassword: mailConfig.gmailAppPassword,
  smtpHost: mailConfig.smtpHost,
  smtpPort: mailConfig.smtpPort,
  smtpUser: mailConfig.smtpUser,
  smtpPass: mailConfig.smtpPass,
  firebaseCredential: FIREBASE_ADMIN_CREDENTIAL,
  firebaseProjectId: resolvedFirebaseProjectId,
  firebaseDatabaseId:
    resolvedFirebaseDatabaseId && resolvedFirebaseDatabaseId !== '(default)'
      ? resolvedFirebaseDatabaseId
      : null,
  googleSignInEnabled,
  persistentSecretsConfigured: PERSISTENT_SECRETS_CONFIGURED,
  googleMapsApiKey:
    process.env.GOOGLE_MAPS_API_KEY?.trim() || process.env.VITE_GOOGLE_MAPS_API_KEY?.trim() || null,
  defaultAdminEmail: (
    process.env.ADMIN_EMAIL?.trim() ||
    rawAdminEmails[0] ||
    'sanxsandesh@gmail.com'
  ).toLowerCase(),
  defaultAdminPassword: resolvedAdminPassword,
};
