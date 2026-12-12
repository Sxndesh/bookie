export const ADMIN_LOCKOUT_MAX_ATTEMPTS = 5;
export const ADMIN_LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes

interface LockoutRecord {
  failures: number;
  lockedUntil: number | null;
  lastAttemptAt: number;
}

export interface LockoutStatus {
  locked: boolean;
  retryAfterSec: number;
  failures: number;
  lockedUntil: number | null;
}

/**
 * Tracks consecutive failed admin login attempts per client IP and per target email.
 * Enforces an explicit 15-minute lockout after 5 consecutive failures.
 */
export class AdminLockoutManager {
  private readonly records = new Map<string, LockoutRecord>();

  private buildKeys(ip: string, email: string): string[] {
    const keys: string[] = [];
    const cleanIp = (ip || '').trim().toLowerCase();
    const cleanEmail = (email || '').trim().toLowerCase();
    if (cleanIp) keys.push(`ip:${cleanIp}`);
    if (cleanEmail) keys.push(`email:${cleanEmail}`);
    return keys;
  }

  private pruneStale(nowMs: number): void {
    for (const [key, rec] of this.records.entries()) {
      const lockExpired = rec.lockedUntil !== null && rec.lockedUntil <= nowMs;
      const idleExpired = rec.lockedUntil === null && nowMs - rec.lastAttemptAt > ADMIN_LOCKOUT_DURATION_MS;
      if (lockExpired || idleExpired) {
        this.records.delete(key);
      }
    }
    if (this.records.size > 5000) {
      let removed = 0;
      for (const key of this.records.keys()) {
        this.records.delete(key);
        if (++removed >= 2500) break;
      }
    }
  }

  check(ip: string, email: string, nowMs: number = Date.now()): LockoutStatus {
    this.pruneStale(nowMs);
    let maxLockedUntil: number | null = null;
    let maxFailures = 0;

    for (const key of this.buildKeys(ip, email)) {
      const rec = this.records.get(key);
      if (!rec) continue;
      if (rec.failures > maxFailures) maxFailures = rec.failures;
      if (rec.lockedUntil && rec.lockedUntil > nowMs) {
        if (maxLockedUntil === null || rec.lockedUntil > maxLockedUntil) {
          maxLockedUntil = rec.lockedUntil;
        }
      }
    }

    if (maxLockedUntil !== null) {
      return {
        locked: true,
        retryAfterSec: Math.max(1, Math.ceil((maxLockedUntil - nowMs) / 1000)),
        failures: maxFailures,
        lockedUntil: maxLockedUntil,
      };
    }

    return {
      locked: false,
      retryAfterSec: 0,
      failures: maxFailures,
      lockedUntil: null,
    };
  }

  recordFailure(ip: string, email: string, nowMs: number = Date.now()): LockoutStatus {
    this.pruneStale(nowMs);
    let maxLockedUntil: number | null = null;
    let maxFailures = 0;

    for (const key of this.buildKeys(ip, email)) {
      const existing = this.records.get(key);
      const nextFailures = (existing?.failures || 0) + 1;
      const lockedUntil =
        nextFailures >= ADMIN_LOCKOUT_MAX_ATTEMPTS
          ? Math.max(existing?.lockedUntil || 0, nowMs + ADMIN_LOCKOUT_DURATION_MS)
          : existing?.lockedUntil || null;

      this.records.set(key, {
        failures: nextFailures,
        lockedUntil,
        lastAttemptAt: nowMs,
      });

      if (nextFailures > maxFailures) maxFailures = nextFailures;
      if (lockedUntil && lockedUntil > nowMs) {
        if (maxLockedUntil === null || lockedUntil > maxLockedUntil) {
          maxLockedUntil = lockedUntil;
        }
      }
    }

    if (maxLockedUntil !== null) {
      return {
        locked: true,
        retryAfterSec: Math.max(1, Math.ceil((maxLockedUntil - nowMs) / 1000)),
        failures: maxFailures,
        lockedUntil: maxLockedUntil,
      };
    }

    return {
      locked: false,
      retryAfterSec: 0,
      failures: maxFailures,
      lockedUntil: null,
    };
  }

  clear(ip: string, email: string): void {
    for (const key of this.buildKeys(ip, email)) {
      this.records.delete(key);
    }
  }
}

export const adminLockoutManager = new AdminLockoutManager();
