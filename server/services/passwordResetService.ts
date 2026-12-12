import crypto from 'crypto';
import type { PasswordResetChannel } from '../../shared/contracts';
import { safeCompareHex, sha256Hex } from '../utils/security';

export const OTP_TTL_MS = 10 * 60 * 1000; // Strict 10-minute expiry
export const RESET_TOKEN_TTL_MS = 10 * 60 * 1000; // Strict 10-minute expiry
export const MAX_OTP_ATTEMPTS = 5;

export interface ResetChallengeRecord {
  challengeId: string;
  uid: string;
  channel: PasswordResetChannel;
  email: string;
  phone: string;
  fullName: string;
  /** SHA-256 hash of challengeId + OTP (plaintext OTP is never stored) */
  otpHash: string;
  expiresAt: number;
  attempts: number;
  verified: boolean;
  consumed: boolean;
  /** True for decoy challenges issued for unregistered identifiers to prevent enumeration */
  isDummy: boolean;
}

export interface ResetTokenRecord {
  /** SHA-256 hash of the raw opaque reset token (plaintext token is never stored) */
  tokenHash: string;
  uid: string;
  challengeId: string;
  expiresAt: number;
  used: boolean;
}

export function maskPhoneNumber(phone: string): string {
  const digits = phone.replace(/\D/g, '').slice(-10);
  if (digits.length < 4) return '+91 ******';
  return `+91 ${digits.slice(0, 2)}******${digits.slice(-2)}`;
}

export function maskEmailAddress(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '***@example.com';
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}${'*'.repeat(Math.max(3, local.length - prefix.length))}@${domain}`;
}

/**
 * Generates a cryptographically uniform 6-digit OTP derived from crypto.randomBytes
 * using rejection sampling so there is zero modulo bias.
 */
export function generateSixDigitOtp(): string {
  const RANGE = 900_000; // 100000..999999
  const MAX_UNBIASED = Math.floor(0x1_0000_0000 / RANGE) * RANGE;
  let value: number;
  do {
    value = crypto.randomBytes(4).readUInt32BE(0);
  } while (value >= MAX_UNBIASED);
  return String(100_000 + (value % RANGE));
}

export function hashResetOtp(challengeId: string, otp: string): string {
  return sha256Hex(`bookie.otp.v2.${challengeId}.${otp.trim()}`);
}

export function hashResetToken(token: string): string {
  return sha256Hex(`bookie.reset.v2.${token.trim()}`);
}

export class PasswordResetManager {
  private challenges = new Map<string, ResetChallengeRecord>();
  private resetTokens = new Map<string, ResetTokenRecord>();

  private pruneExpired(nowMs: number = Date.now()): void {
    for (const [id, ch] of this.challenges.entries()) {
      if (ch.expiresAt + RESET_TOKEN_TTL_MS < nowMs || ch.consumed) {
        this.challenges.delete(id);
      }
    }
    for (const [hash, rec] of this.resetTokens.entries()) {
      if (rec.expiresAt + RESET_TOKEN_TTL_MS < nowMs) {
        this.resetTokens.delete(hash);
      }
    }
    // Bound memory growth if flooded
    if (this.challenges.size > 5000) {
      const excess = this.challenges.size - 2500;
      let removed = 0;
      for (const key of this.challenges.keys()) {
        this.challenges.delete(key);
        if (++removed >= excess) break;
      }
    }
    if (this.resetTokens.size > 5000) {
      const excess = this.resetTokens.size - 2500;
      let removed = 0;
      for (const key of this.resetTokens.keys()) {
        this.resetTokens.delete(key);
        if (++removed >= excess) break;
      }
    }
  }

  createChallenge(params: {
    uid: string;
    channel: PasswordResetChannel;
    email: string;
    phone: string;
    fullName: string;
    nowMs?: number;
  }): { challengeId: string; otp: string; expiresAt: number } {
    const nowMs = params.nowMs ?? Date.now();
    this.pruneExpired(nowMs);

    // Invalidate any prior pending challenges and unconsumed reset tokens for this user + channel
    for (const [id, existing] of this.challenges.entries()) {
      if (!existing.isDummy && existing.uid === params.uid && existing.channel === params.channel) {
        this.challenges.delete(id);
      }
    }
    for (const [tokenHash, rec] of this.resetTokens.entries()) {
      if (rec.uid === params.uid && !rec.used) {
        rec.used = true;
        this.resetTokens.set(tokenHash, rec);
      }
    }

    const challengeId = `rst_${crypto.randomBytes(16).toString('hex')}`;
    const otp = generateSixDigitOtp();
    const expiresAt = nowMs + OTP_TTL_MS;
    const otpHash = hashResetOtp(challengeId, otp);

    this.challenges.set(challengeId, {
      challengeId,
      uid: params.uid,
      channel: params.channel,
      email: params.email,
      phone: params.phone,
      fullName: params.fullName,
      otpHash,
      expiresAt,
      attempts: 0,
      verified: false,
      consumed: false,
      isDummy: false,
    });

    return { challengeId, otp, expiresAt };
  }

  /**
   * Creates an indistinguishable decoy challenge for unregistered identifiers
   * so attackers cannot enumerate whether an email or phone number exists.
   */
  createDummyChallenge(
    channel: PasswordResetChannel,
    nowMs: number = Date.now()
  ): { challengeId: string; expiresAt: number } {
    this.pruneExpired(nowMs);
    const challengeId = `rst_${crypto.randomBytes(16).toString('hex')}`;
    const expiresAt = nowMs + OTP_TTL_MS;
    const decoyHash = sha256Hex(crypto.randomBytes(32).toString('hex'));

    this.challenges.set(challengeId, {
      challengeId,
      uid: '',
      channel,
      email: '',
      phone: '',
      fullName: '',
      otpHash: decoyHash,
      expiresAt,
      attempts: 0,
      verified: false,
      consumed: false,
      isDummy: true,
    });

    return { challengeId, expiresAt };
  }

  getChallenge(challengeId: string): ResetChallengeRecord | null {
    return this.challenges.get(challengeId) || null;
  }

  /** Exposed solely for unit tests to verify plaintext tokens are never retained in memory */
  hasStoredTokenHash(tokenHash: string): boolean {
    return this.resetTokens.has(tokenHash);
  }

  verifyOtp(
    challengeId: string,
    otp: string,
    nowMs: number = Date.now()
  ):
    | { ok: true; resetToken: string; record: ResetChallengeRecord }
    | { ok: false; status: number; error: string } {
    const record = this.challenges.get(challengeId);
    if (!record || record.consumed) {
      return {
        ok: false,
        status: 400,
        error: 'Verification session expired or not found. Please request a new code.',
      };
    }
    if (nowMs > record.expiresAt) {
      this.challenges.delete(challengeId);
      return {
        ok: false,
        status: 400,
        error: 'Verification code expired. Please request a new code.',
      };
    }
    if (record.attempts >= MAX_OTP_ATTEMPTS) {
      this.challenges.delete(challengeId);
      return {
        ok: false,
        status: 429,
        error: 'Too many invalid code attempts. Please request a new code.',
      };
    }

    record.attempts += 1;
    const candidateHash = hashResetOtp(challengeId, otp);
    const matched = !record.isDummy && safeCompareHex(candidateHash, record.otpHash);

    if (!matched) {
      const remaining = Math.max(0, MAX_OTP_ATTEMPTS - record.attempts);
      if (remaining === 0) {
        this.challenges.delete(challengeId);
      }
      return {
        ok: false,
        status: 400,
        error:
          remaining > 0
            ? `Incorrect 6-digit code. ${remaining} attempt(s) remaining.`
            : 'Too many invalid code attempts. Please request a new code.',
      };
    }

    // Mark OTP as verified (single-use OTP: invalidate immediately upon successful verify)
    record.verified = true;
    // Rotate otpHash to random value so the OTP itself cannot be verified a second time
    record.otpHash = sha256Hex(crypto.randomBytes(32).toString('hex'));

    const resetToken = this.issueResetToken(record.uid, record.challengeId, nowMs);
    return { ok: true, resetToken, record };
  }

  private issueResetToken(uid: string, challengeId: string, nowMs: number): string {
    const rawToken = `bookie.reset.v2.${crypto.randomBytes(32).toString('hex')}`;
    const tokenHash = hashResetToken(rawToken);
    this.resetTokens.set(tokenHash, {
      tokenHash,
      uid,
      challengeId,
      expiresAt: nowMs + RESET_TOKEN_TTL_MS,
      used: false,
    });
    return rawToken;
  }

  consumeResetToken(
    token: string,
    nowMs: number = Date.now()
  ): { ok: true; uid: string; challengeId: string } | { ok: false; error: string } {
    const trimmed = token.trim();
    if (!trimmed.startsWith('bookie.reset.v2.') || trimmed.length < 48) {
      return { ok: false, error: 'Invalid password reset token.' };
    }

    const tokenHash = hashResetToken(trimmed);
    const stored = this.resetTokens.get(tokenHash);
    if (!stored) {
      return { ok: false, error: 'Invalid or expired password reset token.' };
    }
    if (stored.used) {
      return {
        ok: false,
        error: 'This password reset session has already been used. Please request a new code.',
      };
    }
    if (nowMs > stored.expiresAt) {
      stored.used = true;
      this.resetTokens.set(tokenHash, stored);
      return { ok: false, error: 'Password reset session expired. Please verify again.' };
    }

    const challenge = this.challenges.get(stored.challengeId);
    if (
      !challenge ||
      challenge.isDummy ||
      !challenge.verified ||
      challenge.consumed ||
      challenge.uid !== stored.uid
    ) {
      stored.used = true;
      this.resetTokens.set(tokenHash, stored);
      return {
        ok: false,
        error: 'Password reset session is no longer valid. Please verify again.',
      };
    }

    // Single-use invalidation: immediately mark both token and challenge consumed
    stored.used = true;
    this.resetTokens.set(tokenHash, stored);
    challenge.consumed = true;
    this.challenges.delete(stored.challengeId);

    return { ok: true, uid: stored.uid, challengeId: stored.challengeId };
  }
}

export const passwordResetManager = new PasswordResetManager();
