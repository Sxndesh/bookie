import crypto from 'crypto';
import { QR_HMAC_SECRET } from '../config';

const HEX_RE = /^[0-9a-fA-F]+$/;

export function safeCompareHex(a: string, b: string): boolean {
  if (!a || !b || a.length % 2 !== 0 || b.length % 2 !== 0) {
    return false;
  }
  if (!HEX_RE.test(a) || !HEX_RE.test(b)) {
    return false;
  }
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function sha256Hex(payload: string | Buffer): string {
  return crypto.createHash('sha256').update(payload).digest('hex');
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

export function computeHmacSha256Hex(payload: string | Buffer, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

export function verifyRazorpayPaymentSignature(
  orderId: string,
  paymentId: string,
  signature: string,
  secret: string
): boolean {
  const expected = computeHmacSha256Hex(`${orderId}|${paymentId}`, secret);
  return safeCompareHex(expected, signature);
}

export function verifyRazorpayWebhookSignature(
  rawBody: Buffer,
  signature: string,
  webhookSecret: string
): boolean {
  const expected = computeHmacSha256Hex(rawBody, webhookSecret);
  return safeCompareHex(expected, signature);
}

export function generateCheckinPin(): string {
  return String(crypto.randomInt(1000, 10000));
}

export function signQrPayload(
  data: { bookingId: string; groundId: string; dateIST: string; uid: string },
  secret: string = QR_HMAC_SECRET
): string {
  const body = Buffer.from(
    JSON.stringify({
      b: data.bookingId,
      g: data.groundId,
      d: data.dateIST,
      u: data.uid,
    }),
    'utf8'
  ).toString('base64url');
  const sig = computeHmacSha256Hex(`bookie.v1.${body}`, secret);
  return `bookie.v1.${body}.${sig}`;
}

export function verifyQrPayload(
  token: string,
  secret: string = QR_HMAC_SECRET
): { valid: boolean; bookingId?: string; groundId?: string; dateIST?: string; uid?: string } {
  const parts = token.trim().split('.');
  if (parts.length !== 4 || parts[0] !== 'bookie' || parts[1] !== 'v1') {
    return { valid: false };
  }
  const [, , body, sig] = parts;
  const expected = computeHmacSha256Hex(`bookie.v1.${body}`, secret);
  if (!safeCompareHex(expected, sig)) {
    return { valid: false };
  }
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as {
      b?: string;
      g?: string;
      d?: string;
      u?: string;
    };
    if (!parsed.b || !parsed.g || !parsed.d || !parsed.u) {
      return { valid: false };
    }
    return {
      valid: true,
      bookingId: parsed.b,
      groundId: parsed.g,
      dateIST: parsed.d,
      uid: parsed.u,
    };
  } catch {
    return { valid: false };
  }
}

export function escapeHtml(input: string): string {
  return String(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function csvEscape(value: string | number | boolean | null | undefined): string {
  const str = String(value ?? '');
  // Neutralize spreadsheet formula injection including leading spaces, tabs, or carriage returns
  const safe = /^[\t\r\n ]*[=+\-@]|^[\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}
