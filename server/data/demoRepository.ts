import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  canCancelBooking,
  computeBookingPricing,
  DAILY_FREE_HOURS_LIMIT,
  findOverlappingBooking,
  getFirstName,
  getISTParts,
  getRollingISTDates,
  getTodayIST,
  HOLD_DURATION_MS,
  isSlotInPastIST,
  isUnpaidUpcomingBooking,
  MAX_ACTIVE_UPCOMING_UNPAID_BOOKINGS,
  normalizeIndianPhone,
  type AdminLog,
  type AdminOverviewResponse,
  type AuthActivityAction,
  type AuthActivityEvent,
  type Booking,
  type ConditionPulseStatus,
  type CreateGroundInput,
  type CreateIssueInput,
  type EmailStatus,
  type GoogleAuthSyncInput,
  type Ground,
  type GroundIssue,
  type GroundSlot,
  type HoldBookingInput,
  type OpenMatchPublic,
  type PaymentRecord,
  type RegisterInput,
  type SelectPlaceGroundInput,
  type SportType,
  type SupportedLang,
  type UpdateGroundInput,
  type UpdateProfileInput,
  type UserAuthSession,
  type UserProfile,
} from '../../shared/contracts';
import { ADMIN_EMAIL_SET, SERVER_CONFIG } from '../config';
import { generateCheckinPin, signQrPayload, verifyQrPayload } from '../utils/security';
import { hashPassword, verifyPassword } from '../utils/session';
import { buildDaySlots, buildSeedGrounds } from './seedData';
import {
  buildOpenMatchProjection,
  computeSdgAndHeatmap,
  HttpError,
  type AuthUserContext,
  type BookieRepository,
  type CancelBookingResult,
  type CredentialAuthResult,
  type OrderFactoryResult,
} from './types';

interface StoredAccount {
  uid: string;
  email: string;
  phone: string;
  passwordHash: string;
  isAdmin: boolean;
  createdAt: string;
}

interface PersistedDatabase {
  accounts: StoredAccount[];
  users: UserProfile[];
  userSessions?: UserAuthSession[];
  loginEvents?: AuthActivityEvent[];
  quotas: Array<[string, number]>;
  grounds: Ground[];
  slots: Array<[string, GroundSlot]>;
  bookings: Booking[];
  payments: PaymentRecord[];
  waitlists: Array<[string, Array<{ uid: string; email: string }>]>;
  issues: GroundIssue[];
  adminLogs: AdminLog[];
  seededDates: string[];
}

class AsyncMutex {
  private chain: Promise<void> = Promise.resolve();

  async runExclusive<T>(fn: () => Promise<T> | T): Promise<T> {
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const prev = this.chain;
    this.chain = prev.then(() => next);
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }
}

const DEFAULT_DB_FILE = path.resolve(process.cwd(), 'server/data/bookie-db.json');

export class DemoMemoryRepository implements BookieRepository {
  private readonly mutex = new AsyncMutex();
  private readonly dbFilePath: string | null;
  private readonly accounts = new Map<string, StoredAccount>();
  private readonly users = new Map<string, UserProfile>();
  private readonly userSessions = new Map<string, UserAuthSession>();
  private readonly loginEvents: AuthActivityEvent[] = [];
  private readonly quotas = new Map<string, number>();
  private readonly grounds = new Map<string, Ground>();
  private readonly slots = new Map<string, GroundSlot>();
  private readonly bookings = new Map<string, Booking>();
  private readonly openMatches = new Map<string, OpenMatchPublic>();
  private readonly payments = new Map<string, PaymentRecord>();
  private readonly waitlists = new Map<string, Array<{ uid: string; email: string }>>();
  private readonly issues = new Map<string, GroundIssue>();
  private readonly adminLogs: AdminLog[] = [];
  private readonly emailClaimed = new Set<string>();
  private readonly seededDates = new Set<string>();
  private seededInitial = false;

  constructor(options?: { inMemoryOnly?: boolean; dbFilePath?: string }) {
    this.dbFilePath = options?.inMemoryOnly ? null : options?.dbFilePath || DEFAULT_DB_FILE;
    if (this.dbFilePath) {
      this.loadFromDiskSync();
    }
  }

  async checkConnection(): Promise<boolean> {
    return false;
  }

  private loadFromDiskSync(): void {
    if (!this.dbFilePath || !fs.existsSync(this.dbFilePath)) return;
    try {
      const raw = fs.readFileSync(this.dbFilePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedDatabase>;
      for (const acc of parsed.accounts || []) this.accounts.set(acc.uid, acc);
      for (const u of parsed.users || []) this.users.set(u.uid, u);
      for (const s of parsed.userSessions || []) this.userSessions.set(s.uid, s);
      for (const ev of parsed.loginEvents || []) this.loginEvents.push(ev);
      for (const [k, v] of parsed.quotas || []) this.quotas.set(k, v);
      for (const g of parsed.grounds || []) this.grounds.set(g.id, g);
      for (const [k, s] of parsed.slots || []) this.slots.set(k, s);
      for (const b of parsed.bookings || []) {
        this.bookings.set(b.id, b);
        if (b.status === 'confirmed' && b.isOpenMatch) {
          const g = this.grounds.get(b.groundId);
          this.openMatches.set(b.id, buildOpenMatchProjection(b, Boolean(g?.isFreeCommunity)));
        }
      }
      for (const p of parsed.payments || []) this.payments.set(p.gatewayPaymentId, p);
      for (const [k, wl] of parsed.waitlists || []) this.waitlists.set(k, wl);
      for (const iss of parsed.issues || []) this.issues.set(iss.id, iss);
      for (const log of parsed.adminLogs || []) this.adminLogs.push(log);
      for (const d of parsed.seededDates || []) this.seededDates.add(d);
      if (this.grounds.size > 0) this.seededInitial = true;
    } catch (err) {
      console.warn('[bookie] Could not load persisted DB file, starting fresh:', (err as Error).message);
    }
  }

  private persistToDiskSync(): void {
    if (!this.dbFilePath) return;
    try {
      const dir = path.dirname(this.dbFilePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const snapshot: PersistedDatabase = {
        accounts: Array.from(this.accounts.values()),
        users: Array.from(this.users.values()),
        userSessions: Array.from(this.userSessions.values()),
        loginEvents: this.loginEvents.slice(0, 200),
        quotas: Array.from(this.quotas.entries()),
        grounds: Array.from(this.grounds.values()),
        slots: Array.from(this.slots.entries()),
        bookings: Array.from(this.bookings.values()),
        payments: Array.from(this.payments.values()),
        waitlists: Array.from(this.waitlists.entries()),
        issues: Array.from(this.issues.values()),
        adminLogs: this.adminLogs.slice(0, 100),
        seededDates: Array.from(this.seededDates.values()),
      };
      const tmpPath = `${this.dbFilePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(snapshot, null, 2), 'utf8');
      fs.renameSync(tmpPath, this.dbFilePath);
    } catch (err) {
      console.warn('[bookie] Failed to persist DB file:', (err as Error).message);
    }
  }

  private ensureDefaultAdminAccountUnlocked(): boolean {
    const adminEmail = SERVER_CONFIG.defaultAdminEmail;
    const adminPassword = SERVER_CONFIG.defaultAdminPassword;
    if (!adminPassword) {
      return false;
    }
    const now = getISTParts().timestampIST;
    const uid = 'admin-primary-1';
    const existingPrimary = this.accounts.get(uid);

    if (
      !existingPrimary ||
      existingPrimary.email.toLowerCase() !== adminEmail ||
      !verifyPassword(adminPassword, existingPrimary.passwordHash)
    ) {
      this.accounts.set(uid, {
        uid,
        email: adminEmail,
        phone: existingPrimary?.phone || '9880054321',
        passwordHash: hashPassword(adminPassword),
        isAdmin: true,
        createdAt: existingPrimary?.createdAt || now,
      });
      const existingProfile = this.users.get(uid);
      this.users.set(uid, {
        uid,
        email: adminEmail,
        emailVerified: true,
        fullName: existingProfile?.fullName || 'Bookie Admin',
        phone: existingProfile?.phone || '9880054321',
        preferredLang: existingProfile?.preferredLang || 'en',
        isProfileComplete: true,
        role: 'admin',
        authProvider: 'admin',
        createdAt: existingProfile?.createdAt || now,
        updatedAt: now,
      });
      return true;
    }
    return false;
  }

  async ensureSeedDataAndRollingSlots(targetDateIST?: string): Promise<void> {
    await this.mutex.runExclusive(() => {
      let dirty = this.ensureDefaultAdminAccountUnlocked();

      if (!this.seededInitial) {
        for (const g of buildSeedGrounds()) {
          if (!this.grounds.has(g.id)) {
            this.grounds.set(g.id, g);
          }
        }
        this.seededInitial = true;
        dirty = true;
      }

      const datesToEnsure = new Set(getRollingISTDates(7));
      if (targetDateIST) datesToEnsure.add(targetDateIST);

      for (const dateIST of datesToEnsure) {
        if (this.seededDates.has(dateIST)) continue;
        for (const ground of this.grounds.values()) {
          const daySlots = buildDaySlots(ground.id, dateIST, ground.isFreeCommunity);
          for (const slot of daySlots) {
            const key = `${ground.id}::${slot.id}`;
            if (!this.slots.has(key)) {
              this.slots.set(key, slot);
            }
          }
        }
        this.seededDates.add(dateIST);
        dirty = true;
      }

      if (this.bookings.size === 0) {
        const dates = getRollingISTDates(3);
        const tomorrow = dates[1] || dates[0];
        this.seedSampleConfirmedBooking({
          id: 'BK-DEMO-101',
          uid: 'seed-player-rohan',
          userName: 'Rohan Kulkarni',
          userEmail: 'rohan@bookie.local',
          userPhone: '9900112233',
          groundId: 'ground-koramangala',
          sport: 'Cricket',
          dateIST: tomorrow,
          hour: 17,
          isOpenMatch: true,
          maxPlayers: 10,
        });
        this.seedSampleConfirmedBooking({
          id: 'BK-DEMO-102',
          uid: 'seed-player-divya',
          userName: 'Divya Menon',
          userEmail: 'divya@bookie.local',
          userPhone: '9845667788',
          groundId: 'ground-indiranagar',
          sport: 'Football',
          dateIST: tomorrow,
          hour: 19,
          isOpenMatch: true,
          maxPlayers: 8,
        });
        dirty = true;
      }

      if (dirty) this.persistToDiskSync();
    });
  }

  private seedSampleConfirmedBooking(params: {
    id: string;
    uid: string;
    userName: string;
    userEmail: string;
    userPhone: string;
    groundId: string;
    sport: SportType;
    dateIST: string;
    hour: number;
    isOpenMatch: boolean;
    maxPlayers: number;
  }): void {
    const ground = this.grounds.get(params.groundId);
    if (!ground) return;
    const slotId = `${params.dateIST}_${String(params.hour).padStart(2, '0')}00`;
    const slot = this.slots.get(`${ground.id}::${slotId}`);
    if (!slot || slot.status !== 'available') return;

    const now = getISTParts().timestampIST;
    const pricing = computeBookingPricing(ground.pricePerHour, 1, params.maxPlayers);
    const pin = generateCheckinPin();
    const qrPayload = signQrPayload({
      bookingId: params.id,
      groundId: ground.id,
      dateIST: params.dateIST,
      uid: params.uid,
    });
    const booking: Booking = {
      id: params.id,
      uid: params.uid,
      userName: params.userName,
      userEmail: params.userEmail,
      userPhone: params.userPhone,
      groundId: ground.id,
      groundName: ground.name,
      groundArea: ground.area,
      groundCoordinates: ground.coordinates,
      sport: params.sport,
      dateIST: params.dateIST,
      slotIds: [slotId],
      startTime: slot.startTime,
      endTime: slot.endTime,
      hours: 1,
      amountInPaise: pricing.amountInPaise,
      amountInRupees: pricing.amountInRupees,
      costPerPlayer: pricing.costPerPlayer,
      isOpenMatch: params.isOpenMatch,
      maxPlayers: params.maxPlayers,
      joinedPlayers: [
        { uid: params.uid, displayName: getFirstName(params.userName) },
        { uid: 'seed-player-kiran', displayName: 'Kiran' },
        { uid: 'seed-player-sana', displayName: 'Sana' },
      ],
      status: 'confirmed',
      paymentMode: ground.pricePerHour === 0 ? 'free' : 'cash',
      paymentStatus: ground.pricePerHour === 0 ? 'free' : 'cash_on_arrival',
      gatewayOrderId: null,
      gatewayPaymentId: ground.pricePerHour === 0 ? null : `cash_seed_${params.id}`,
      checkinPin: pin,
      qrPayload,
      checkedInAt: null,
      emailStatus: 'preview_only',
      emailSentAt: now,
      emailHtmlPreview: null,
      holdExpiresAt: null,
      createdAt: now,
      updatedAt: now,
    };

    slot.status = 'booked';
    slot.bookingId = booking.id;
    this.bookings.set(booking.id, booking);
    if (booking.isOpenMatch) {
      this.openMatches.set(
        booking.id,
        buildOpenMatchProjection(booking, ground.isFreeCommunity)
      );
    }
    if (booking.gatewayPaymentId) {
      this.payments.set(booking.gatewayPaymentId, {
        gatewayPaymentId: booking.gatewayPaymentId,
        bookingId: booking.id,
        uid: booking.uid,
        amountInPaise: booking.amountInPaise,
        currency: 'INR',
        status: 'cash_on_arrival',
        method: 'cash_at_ground',
        verifiedAt: now,
      });
    }
  }

  // ============================================================================
  // CREDENTIAL, GOOGLE & ADMIN AUTHENTICATION (PERSISTED IN DATABASE)
  // ============================================================================

  private recordAuthEventUnlocked(
    profile: UserProfile,
    isAdmin: boolean,
    action: AuthActivityAction
  ): void {
    const now = getISTParts().timestampIST;
    const provider = profile.authProvider || (isAdmin ? 'admin' : 'credentials');
    const prev = this.userSessions.get(profile.uid);
    const isLogout = action === 'logout';

    const updatedSession: UserAuthSession = {
      uid: profile.uid,
      fullName: profile.fullName || profile.email || `Player ${profile.phone?.slice(-4) || ''}`.trim(),
      email: profile.email || '',
      phone: profile.phone || '',
      authProvider: provider,
      isAdmin: isAdmin || Boolean(prev?.isAdmin),
      sessionStatus: isLogout ? 'logged_out' : 'logged_in',
      lastLoginAt: isLogout ? prev?.lastLoginAt || now : now,
      lastLogoutAt: isLogout ? now : prev?.lastLogoutAt || null,
      lastSeenAt: now,
      loginCount: isLogout ? prev?.loginCount || 1 : (prev?.loginCount || 0) + 1,
    };
    this.userSessions.set(profile.uid, updatedSession);

    this.loginEvents.unshift({
      id: `AUTH-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      uid: profile.uid,
      fullName: updatedSession.fullName,
      email: updatedSession.email,
      phone: updatedSession.phone,
      authProvider: provider,
      action,
      timestampIST: now,
    });
    if (this.loginEvents.length > 200) {
      this.loginEvents.length = 200;
    }
  }

  async registerWithCredentials(input: RegisterInput): Promise<CredentialAuthResult> {
    return this.mutex.runExclusive(() => {
      this.ensureDefaultAdminAccountUnlocked();
      const normalizedEmail = (input.email || '').trim().toLowerCase();
      const normalizedPhone = normalizeIndianPhone(input.phone || '');

      for (const acc of this.accounts.values()) {
        if (normalizedEmail && acc.email && acc.email.toLowerCase() === normalizedEmail) {
          throw new HttpError(409, 'An account with this email already exists. Please sign in.', 'EMAIL_EXISTS');
        }
        if (normalizedPhone && acc.phone && normalizeIndianPhone(acc.phone) === normalizedPhone) {
          throw new HttpError(409, 'An account with this phone number already exists. Please sign in.', 'PHONE_EXISTS');
        }
      }

      const now = getISTParts().timestampIST;
      const uid = `usr-${crypto.randomBytes(6).toString('hex')}`;
      const isAdmin = Boolean(normalizedEmail && ADMIN_EMAIL_SET.has(normalizedEmail));
      const account: StoredAccount = {
        uid,
        email: normalizedEmail,
        phone: normalizedPhone,
        passwordHash: hashPassword(input.password),
        isAdmin,
        createdAt: now,
      };
      this.accounts.set(uid, account);

      const profile: UserProfile = {
        uid,
        email: normalizedEmail,
        emailVerified: true,
        fullName: input.fullName.trim(),
        phone: normalizedPhone,
        preferredLang: 'en',
        isProfileComplete: Boolean(input.fullName.trim() && (normalizedPhone || normalizedEmail)),
        role: isAdmin ? 'admin' : 'player',
        authProvider: 'credentials',
        isBanned: false,
        noShowCount: 0,
        createdAt: now,
        updatedAt: now,
      };
      this.users.set(uid, profile);
      this.recordAuthEventUnlocked(profile, isAdmin, 'register');
      this.persistToDiskSync();
      return { user: { ...profile }, isAdmin };
    });
  }

  async loginWithCredentials(identifier: string, password: string): Promise<CredentialAuthResult> {
    return this.mutex.runExclusive(() => {
      this.ensureDefaultAdminAccountUnlocked();
      const trimmed = identifier.trim();
      const lowerEmail = trimmed.toLowerCase();
      const normalizedPhone = normalizeIndianPhone(trimmed);

      const account = Array.from(this.accounts.values()).find((a) => {
        if (trimmed.includes('@')) {
          return a.email.toLowerCase() === lowerEmail;
        }
        return Boolean(normalizedPhone && normalizeIndianPhone(a.phone) === normalizedPhone);
      });

      if (!account || !verifyPassword(password, account.passwordHash)) {
        throw new HttpError(
          401,
          'Invalid email/phone or password. Check your details or create an account.',
          'INVALID_CREDENTIALS'
        );
      }

      const profile = this.users.get(account.uid) || {
        uid: account.uid,
        email: account.email,
        emailVerified: true,
        fullName: account.email ? account.email.split('@')[0] : `Player ${account.phone.slice(-4)}`,
        phone: normalizeIndianPhone(account.phone),
        preferredLang: 'en' as SupportedLang,
        isProfileComplete: true,
        role: account.isAdmin ? ('admin' as const) : ('player' as const),
        authProvider: 'credentials' as const,
        createdAt: account.createdAt,
        updatedAt: getISTParts().timestampIST,
      };
      if (!profile.role) profile.role = account.isAdmin ? 'admin' : 'player';
      if (profile.isBanned) {
        throw new HttpError(403, 'Account suspended', 'ACCOUNT_SUSPENDED');
      }
      this.users.set(account.uid, profile);
      this.recordAuthEventUnlocked(profile, account.isAdmin, 'login');
      this.persistToDiskSync();
      return { user: { ...profile }, isAdmin: account.isAdmin };
    });
  }

  async loginAdminWithCredentials(email: string, password: string): Promise<CredentialAuthResult> {
    return this.mutex.runExclusive(() => {
      this.ensureDefaultAdminAccountUnlocked();
      const normalized = email.trim().toLowerCase();
      const account = Array.from(this.accounts.values()).find(
        (a) => a.email.toLowerCase() === normalized && a.isAdmin
      );
      if (!account || !verifyPassword(password, account.passwordHash)) {
        throw new HttpError(
          401,
          'Invalid admin email or password.',
          'INVALID_ADMIN_CREDENTIALS'
        );
      }
      const profile = this.users.get(account.uid) || {
        uid: account.uid,
        email: account.email,
        emailVerified: true,
        fullName: 'Bookie Admin',
        phone: account.phone || '9880054321',
        preferredLang: 'en' as SupportedLang,
        isProfileComplete: true,
        authProvider: 'admin' as const,
        isBanned: false,
        noShowCount: 0,
        createdAt: account.createdAt,
        updatedAt: getISTParts().timestampIST,
      };
      if (profile.isBanned) {
        throw new HttpError(403, 'Account suspended', 'ACCOUNT_SUSPENDED');
      }
      this.users.set(account.uid, profile);
      this.recordAuthEventUnlocked(profile, true, 'admin_login');
      this.persistToDiskSync();
      return { user: { ...profile }, isAdmin: true };
    });
  }

  async syncGoogleUser(input: GoogleAuthSyncInput): Promise<CredentialAuthResult> {
    return this.mutex.runExclusive(() => {
      this.ensureDefaultAdminAccountUnlocked();
      const normalizedEmail = input.email.trim().toLowerCase();
      const now = getISTParts().timestampIST;

      // Match existing user by uid or email
      let existing =
        this.users.get(input.uid) ||
        Array.from(this.users.values()).find((u) => u.email.toLowerCase() === normalizedEmail);

      if (ADMIN_EMAIL_SET.has(normalizedEmail) || normalizedEmail === SERVER_CONFIG.defaultAdminEmail) {
        throw new HttpError(
          403,
          'Admin accounts must sign in using verified Admin credentials.',
          'ADMIN_GOOGLE_SYNC_BLOCKED'
        );
      }

      const isAdmin = false;
      if (existing) {
        if (existing.isBanned) {
          throw new HttpError(403, 'Account suspended', 'ACCOUNT_SUSPENDED');
        }
        existing.email = normalizedEmail;
        existing.emailVerified = true;
        if (!existing.fullName) existing.fullName = input.fullName;
        existing.authProvider = existing.authProvider || 'google';
        existing.role = 'player';
        existing.updatedAt = now;
        this.users.set(existing.uid, existing);
        this.recordAuthEventUnlocked(existing, isAdmin, 'login');
        this.persistToDiskSync();
        return { user: { ...existing }, isAdmin };
      }

      const profile: UserProfile = {
        uid: input.uid,
        email: normalizedEmail,
        emailVerified: true,
        fullName: input.fullName.trim() || normalizedEmail.split('@')[0],
        phone: '',
        preferredLang: 'en',
        isProfileComplete: true,
        role: 'player',
        authProvider: 'google',
        isBanned: false,
        noShowCount: 0,
        createdAt: now,
        updatedAt: now,
      };
      this.users.set(profile.uid, profile);
      this.recordAuthEventUnlocked(profile, isAdmin, 'login');
      this.persistToDiskSync();
      return { user: { ...profile }, isAdmin };
    });
  }

  async findAccountByRecoveryChannel(
    channel: 'phone' | 'email',
    identifier: string
  ): Promise<{ uid: string; email: string; phone: string; fullName: string } | null> {
    return this.mutex.runExclusive(() => {
      this.ensureDefaultAdminAccountUnlocked();
      if (channel === 'phone') {
        const digits = normalizeIndianPhone(identifier);
        if (!digits) return null;
        const matchedAccount = Array.from(this.accounts.values()).find(
          (a) => normalizeIndianPhone(a.phone) === digits
        );
        const matchedUser =
          (matchedAccount ? this.users.get(matchedAccount.uid) : undefined) ||
          Array.from(this.users.values()).find((u) => normalizeIndianPhone(u.phone) === digits);
        const uid = matchedAccount?.uid || matchedUser?.uid;
        if (!uid) return null;
        return {
          uid,
          email: matchedUser?.email || matchedAccount?.email || '',
          phone: matchedUser?.phone || matchedAccount?.phone || digits,
          fullName: matchedUser?.fullName || `Player ${digits.slice(-4)}`,
        };
      }

      const normalizedEmail = identifier.trim().toLowerCase();
      if (!normalizedEmail) return null;
      const matchedAccount = Array.from(this.accounts.values()).find(
        (a) => a.email.toLowerCase() === normalizedEmail
      );
      const matchedUser =
        (matchedAccount ? this.users.get(matchedAccount.uid) : undefined) ||
        Array.from(this.users.values()).find((u) => u.email.toLowerCase() === normalizedEmail);
      const uid = matchedAccount?.uid || matchedUser?.uid;
      if (!uid) return null;
      return {
        uid,
        email: matchedUser?.email || matchedAccount?.email || normalizedEmail,
        phone: matchedUser?.phone || matchedAccount?.phone || '',
        fullName: matchedUser?.fullName || normalizedEmail.split('@')[0] || 'Player',
      };
    });
  }

  async resetAccountPassword(uid: string, newPassword: string): Promise<UserProfile> {
    return this.mutex.runExclusive(() => {
      const now = getISTParts().timestampIST;
      const existingAcc = this.accounts.get(uid);
      const existingUser = this.users.get(uid);
      if (!existingAcc && !existingUser) {
        throw new HttpError(404, 'Account not found for password reset.', 'ACCOUNT_NOT_FOUND');
      }

      const passwordHash = hashPassword(newPassword);
      if (existingAcc) {
        existingAcc.passwordHash = passwordHash;
        this.accounts.set(uid, existingAcc);
      } else if (existingUser) {
        this.accounts.set(uid, {
          uid: existingUser.uid,
          email: existingUser.email,
          phone: existingUser.phone,
          passwordHash,
          isAdmin: Boolean(existingUser.email && ADMIN_EMAIL_SET.has(existingUser.email.toLowerCase())),
          createdAt: existingUser.createdAt || now,
        });
      }

      const profile: UserProfile = existingUser || {
        uid,
        email: existingAcc?.email || '',
        emailVerified: true,
        fullName: existingAcc?.email
          ? existingAcc.email.split('@')[0]
          : `Player ${(existingAcc?.phone || '').slice(-4)}`,
        phone: existingAcc?.phone || '',
        preferredLang: 'en',
        isProfileComplete: true,
        authProvider: 'credentials',
        createdAt: existingAcc?.createdAt || now,
        updatedAt: now,
      };
      profile.updatedAt = now;
      this.users.set(uid, profile);
      this.persistToDiskSync();
      return { ...profile };
    });
  }

  async recordUserLogout(authUser: AuthUserContext): Promise<void> {
    await this.mutex.runExclusive(() => {
      const now = getISTParts().timestampIST;
      const profile = this.users.get(authUser.uid) || {
        uid: authUser.uid,
        email: authUser.email,
        emailVerified: authUser.emailVerified,
        fullName: authUser.displayName || authUser.email || 'Player',
        phone: authUser.phone || '',
        preferredLang: 'en' as SupportedLang,
        isProfileComplete: true,
        authProvider: authUser.isAdmin ? ('admin' as const) : ('credentials' as const),
        createdAt: now,
        updatedAt: now,
      };
      this.recordAuthEventUnlocked(profile, authUser.isAdmin, 'logout');
      this.persistToDiskSync();
    });
  }

  async touchUserPresence(authUser: AuthUserContext): Promise<void> {
    await this.mutex.runExclusive(() => {
      const now = getISTParts().timestampIST;
      const profile = this.users.get(authUser.uid);
      const existing = this.userSessions.get(authUser.uid);
      if (existing) {
        existing.lastSeenAt = now;
        if (profile) {
          existing.fullName = profile.fullName || existing.fullName;
          existing.email = profile.email || existing.email;
          existing.phone = profile.phone || existing.phone;
        }
        this.userSessions.set(authUser.uid, existing);
      } else if (profile) {
        this.userSessions.set(authUser.uid, {
          uid: profile.uid,
          fullName: profile.fullName || profile.email || 'Player',
          email: profile.email || '',
          phone: profile.phone || '',
          authProvider: profile.authProvider || (authUser.isAdmin ? 'admin' : 'credentials'),
          isAdmin: authUser.isAdmin,
          sessionStatus: 'logged_in',
          lastLoginAt: profile.updatedAt || now,
          lastLogoutAt: null,
          lastSeenAt: now,
          loginCount: 1,
        });
      }
      this.persistToDiskSync();
    });
  }

  private releaseExpiredHoldsUnlocked(groundId?: string, dateIST?: string): void {
    const nowMs = Date.now();
    for (const slot of this.slots.values()) {
      if (groundId && slot.groundId !== groundId) continue;
      if (dateIST && slot.dateIST !== dateIST) continue;
      if (slot.status === 'held' && slot.heldUntil !== null && slot.heldUntil <= nowMs) {
        const heldBookingId = slot.bookingId;
        slot.status = 'available';
        slot.heldByUid = null;
        slot.heldUntil = null;
        slot.bookingId = null;
        if (heldBookingId) {
          const booking = this.bookings.get(heldBookingId);
          if (booking && booking.status === 'held') {
            booking.status = 'cancelled';
            booking.updatedAt = getISTParts().timestampIST;
          }
        }
      }
    }
  }

  async getOrCreateUser(authUser: AuthUserContext): Promise<UserProfile> {
    return this.mutex.runExclusive(() => {
      const existing = this.users.get(authUser.uid);
      if (existing) return { ...existing };
      const now = getISTParts().timestampIST;
      const isLoadUser = authUser.uid.startsWith('load-');
      const profile: UserProfile = {
        uid: authUser.uid,
        email: authUser.email,
        emailVerified: authUser.emailVerified,
        fullName: authUser.displayName || (isLoadUser ? `Player ${authUser.uid}` : ''),
        phone: authUser.phone || (isLoadUser ? '9876543210' : ''),
        preferredLang: 'en',
        isProfileComplete: true,
        createdAt: now,
        updatedAt: now,
      };
      this.users.set(authUser.uid, profile);
      this.persistToDiskSync();
      return { ...profile };
    });
  }

  async updateUserProfile(
    authUser: AuthUserContext,
    input: UpdateProfileInput
  ): Promise<UserProfile> {
    return this.mutex.runExclusive(() => {
      const now = getISTParts().timestampIST;
      const existing = this.users.get(authUser.uid);
      const normalizedPhone = normalizeIndianPhone(input.phone);
      const updated: UserProfile = {
        uid: authUser.uid,
        email: existing?.email || authUser.email,
        emailVerified: authUser.emailVerified,
        fullName: input.fullName,
        phone: normalizedPhone,
        preferredLang: input.preferredLang,
        isProfileComplete: true,
        role: existing?.role || (authUser.isAdmin ? 'admin' : 'player'),
        authProvider: existing?.authProvider,
        createdAt: existing?.createdAt || now,
        updatedAt: now,
      };
      this.users.set(authUser.uid, updated);
      const existingAcc = this.accounts.get(authUser.uid);
      if (existingAcc && normalizedPhone) {
        existingAcc.phone = normalizedPhone;
        this.accounts.set(authUser.uid, existingAcc);
      }
      this.persistToDiskSync();
      return { ...updated };
    });
  }

  async getDailyFreeHoursUsed(uid: string, dateIST: string): Promise<number> {
    return this.mutex.runExclusive(() => this.quotas.get(`${uid}_${dateIST}`) || 0);
  }

  async listGrounds(filters: {
    sport?: string;
    search?: string;
    includeInactive?: boolean;
  }): Promise<Ground[]> {
    await this.ensureSeedDataAndRollingSlots();
    return this.mutex.runExclusive(() => {
      let list = Array.from(this.grounds.values());
      if (!filters.includeInactive) {
        list = list.filter((g) => g.isActive);
      }
      if (filters.sport && filters.sport !== 'All') {
        const sp = filters.sport.toLowerCase();
        list = list.filter((g) => g.sportTypes.some((s) => s.toLowerCase() === sp));
      }
      if (filters.search?.trim()) {
        const q = filters.search.trim().toLowerCase();
        list = list.filter(
          (g) =>
            g.name.toLowerCase().includes(q) ||
            g.area.toLowerCase().includes(q) ||
            g.city.toLowerCase().includes(q) ||
            g.address.toLowerCase().includes(q) ||
            (g.nameMap.kn || '').toLowerCase().includes(q) ||
            (g.nameMap.hi || '').toLowerCase().includes(q) ||
            g.sportTypes.some((s) => s.toLowerCase() === q || s.toLowerCase().includes(q))
        );
      }
      return list.sort((a, b) => a.distanceKm - b.distanceKm);
    });
  }

  async getGroundById(groundId: string): Promise<Ground | null> {
    await this.ensureSeedDataAndRollingSlots();
    return this.mutex.runExclusive(() => {
      const g = this.grounds.get(groundId);
      return g ? { ...g } : null;
    });
  }

  async upsertExternalGround(input: SelectPlaceGroundInput): Promise<Ground> {
    await this.ensureSeedDataAndRollingSlots();
    return this.mutex.runExclusive(() => {
      const id = `gplace-${input.placeId}`;
      const existing = this.grounds.get(id);
      const now = getISTParts().timestampIST;

      if (existing) {
        existing.distanceKm = input.distanceKm;
        if (input.imageUrl) existing.imageUrl = input.imageUrl;
        if (input.rating) existing.rating = input.rating;
        // Ensure rolling 7-day slots exist for this venue
        for (const dateIST of getRollingISTDates(7)) {
          for (const slot of buildDaySlots(id, dateIST, existing.isFreeCommunity)) {
            const key = `${id}::${slot.id}`;
            if (!this.slots.has(key)) this.slots.set(key, slot);
          }
        }
        this.persistToDiskSync();
        return { ...existing };
      }

      const ground: Ground = {
        id,
        placeId: input.placeId,
        source: 'google_places',
        name: input.name,
        nameMap: { en: input.name },
        city: input.city,
        area: input.area,
        address: input.address,
        distanceKm: input.distanceKm,
        coordinates: { lat: input.lat, lng: input.lng },
        sportTypes: input.sportTypes,
        pricePerHour: input.pricePerHour,
        isFreeCommunity: input.pricePerHour === 0,
        amenities: input.amenities,
        imageUrl:
          input.imageUrl || '/src/assets/images/ground_koramangala_cricket_1796404664825.jpg',
        rating: input.rating,
        userRatingCount: input.userRatingCount,
        googleMapsUri: input.googleMapsUri,
        isActive: true,
        latestConditionPulse: {
          status: 'playable',
          updatedByUid: 'google-places',
          updatedByName: 'Verified Venue',
          updatedAt: now,
        },
        createdAt: now,
      };

      this.grounds.set(id, ground);
      for (const dateIST of getRollingISTDates(7)) {
        for (const slot of buildDaySlots(id, dateIST, ground.isFreeCommunity)) {
          this.slots.set(`${id}::${slot.id}`, slot);
        }
      }
      this.persistToDiskSync();
      return { ...ground };
    });
  }

  async getGroundSlots(
    groundId: string,
    dateIST: string
  ): Promise<{ ground: Ground; slots: GroundSlot[] }> {
    await this.ensureSeedDataAndRollingSlots(dateIST);
    return this.mutex.runExclusive(() => {
      const ground = this.grounds.get(groundId);
      if (!ground) throw new HttpError(404, 'Ground not found', 'GROUND_NOT_FOUND');
      this.releaseExpiredHoldsUnlocked(groundId, dateIST);

      const slots: GroundSlot[] = [];
      for (const slot of this.slots.values()) {
        if (slot.groundId === groundId && slot.dateIST === dateIST) {
          slots.push({ ...slot });
        }
      }
      // If a newly added external ground needs slots for target dateIST
      if (slots.length === 0) {
        const freshSlots = buildDaySlots(ground.id, dateIST, ground.isFreeCommunity);
        for (const slot of freshSlots) {
          this.slots.set(`${ground.id}::${slot.id}`, slot);
          slots.push({ ...slot });
        }
        this.persistToDiskSync();
      }
      slots.sort((a, b) => a.hour - b.hour);
      return { ground: { ...ground }, slots };
    });
  }

  async updateGroundCondition(
    groundId: string,
    status: ConditionPulseStatus,
    actor: AuthUserContext
  ): Promise<Ground> {
    return this.mutex.runExclusive(() => {
      const ground = this.grounds.get(groundId);
      if (!ground) throw new HttpError(404, 'Ground not found', 'GROUND_NOT_FOUND');
      const user = this.users.get(actor.uid);
      ground.latestConditionPulse = {
        status,
        updatedByUid: actor.uid,
        updatedByName: user?.fullName ? getFirstName(user.fullName) : 'Community Player',
        updatedAt: getISTParts().timestampIST,
      };
      this.persistToDiskSync();
      return { ...ground };
    });
  }

  async holdBooking(
    authUser: AuthUserContext,
    input: HoldBookingInput,
    _orderFactory: (amountInPaise: number, bookingId: string) => Promise<OrderFactoryResult>
  ) {
    await this.ensureSeedDataAndRollingSlots(input.dateIST);
    const uniqueSlotIds = Array.from(new Set(input.slotIds)).sort();

    const booking = await this.mutex.runExclusive(() => {
      const ground = this.grounds.get(input.groundId);
      if (!ground || !ground.isActive) {
        throw new HttpError(404, 'Venue not found or inactive', 'GROUND_NOT_FOUND');
      }
      if (!ground.sportTypes.includes(input.sport)) {
        throw new HttpError(400, `${input.sport} is not available at this venue`, 'INVALID_SPORT');
      }

      const user = this.users.get(authUser.uid) || {
        uid: authUser.uid,
        email: authUser.email,
        emailVerified: authUser.emailVerified,
        fullName: authUser.displayName || 'Player',
        phone: authUser.phone || '',
        preferredLang: 'en' as SupportedLang,
        isProfileComplete: true,
        isBanned: false,
        noShowCount: 0,
        createdAt: getISTParts().timestampIST,
        updatedAt: getISTParts().timestampIST,
      };

      if (user.isBanned) {
        throw new HttpError(403, 'Account suspended', 'ACCOUNT_SUSPENDED');
      }

      this.releaseExpiredHoldsUnlocked(ground.id, input.dateIST);
      const nowMs = Date.now();

      // Anti-abuse: enforce atomic cap of at most 2 active upcoming unpaid bookings across all grounds
      // and prevent duplicate overlapping slot bookings at the same IST date & hour across grounds.
      const userBookings = Array.from(this.bookings.values()).filter((b) => b.uid === authUser.uid);
      const overlapping = findOverlappingBooking(userBookings, input.dateIST, uniqueSlotIds, nowMs);
      if (overlapping) {
        throw new HttpError(
          409,
          `You already have a booking (${overlapping.groundName}, ${overlapping.startTime}–${overlapping.endTime} IST) overlapping this time slot.`,
          'OVERLAPPING_SLOT_BOOKING'
        );
      }

      const activeUnpaidCount = userBookings.filter((b) => isUnpaidUpcomingBooking(b, nowMs)).length;
      if (activeUnpaidCount >= MAX_ACTIVE_UPCOMING_UNPAID_BOOKINGS) {
        throw new HttpError(
          409,
          `Anti-hoarding limit reached: You can hold at most ${MAX_ACTIVE_UPCOMING_UNPAID_BOOKINGS} active upcoming unpaid bookings across all grounds. Check in or cancel an existing booking first.`,
          'ACTIVE_UNPAID_LIMIT_EXCEEDED'
        );
      }

      const targetSlots: GroundSlot[] = [];
      for (const slotId of uniqueSlotIds) {
        if (!slotId.startsWith(`${input.dateIST}_`)) {
          throw new HttpError(400, 'All slots must belong to the selected IST date', 'DATE_MISMATCH');
        }
        const slot = this.slots.get(`${ground.id}::${slotId}`);
        if (!slot) throw new HttpError(404, `Slot ${slotId} not found`, 'SLOT_NOT_FOUND');
        if (isSlotInPastIST(slot.dateIST, slot.startTime, nowMs)) {
          throw new HttpError(400, `Slot ${slot.startTime} IST has already started`, 'PAST_SLOT');
        }
        if (slot.status !== 'available') {
          throw new HttpError(
            409,
            `Slot ${slot.startTime} is already ${slot.status}. Pick another slot or join the waitlist.`,
            'SLOT_CONFLICT'
          );
        }
        targetSlots.push(slot);
      }

      const quotaKey = `${authUser.uid}_${input.dateIST}`;
      const usedHours = this.quotas.get(quotaKey) || 0;
      if (ground.isFreeCommunity || ground.pricePerHour === 0) {
        if (usedHours + targetSlots.length > DAILY_FREE_HOURS_LIMIT) {
          throw new HttpError(
            409,
            `Fair-play limit reached: Free community grounds allow ${DAILY_FREE_HOURS_LIMIT} hours/day (used ${usedHours}h).`,
            'QUOTA_EXCEEDED'
          );
        }
      }

      targetSlots.sort((a, b) => a.hour - b.hour);
      const pricing = computeBookingPricing(
        ground.pricePerHour,
        targetSlots.length,
        input.isOpenMatch ? input.maxPlayers : 1
      );
      const nowIST = getISTParts(nowMs).timestampIST;
      const bookingId = `BK-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      const isFree = pricing.amountInPaise === 0;

      // Cash-only pay-at-ground & free community bookings confirm atomically
      const checkinPin = generateCheckinPin();
      const qrPayload = signQrPayload({
        bookingId,
        groundId: ground.id,
        dateIST: input.dateIST,
        uid: authUser.uid,
      });
      const cashPaymentId = isFree ? null : `cash_${crypto.randomBytes(5).toString('hex')}`;

      const created: Booking = {
        id: bookingId,
        uid: authUser.uid,
        userName: user.fullName || authUser.displayName || 'Community Player',
        userEmail: user.email || authUser.email,
        userPhone: user.phone || authUser.phone || '',
        groundId: ground.id,
        groundName: ground.name,
        groundArea: ground.area,
        groundCoordinates: ground.coordinates,
        sport: input.sport,
        dateIST: input.dateIST,
        slotIds: targetSlots.map((s) => s.id),
        startTime: targetSlots[0].startTime,
        endTime: targetSlots[targetSlots.length - 1].endTime,
        hours: targetSlots.length,
        amountInPaise: pricing.amountInPaise,
        amountInRupees: pricing.amountInRupees,
        costPerPlayer: pricing.costPerPlayer,
        isOpenMatch: input.isOpenMatch,
        maxPlayers: input.isOpenMatch ? input.maxPlayers : 1,
        joinedPlayers: [
          { uid: authUser.uid, displayName: getFirstName(user.fullName || 'Host') },
        ],
        status: 'confirmed',
        paymentMode: isFree ? 'free' : 'cash',
        paymentStatus: isFree ? 'free' : 'cash_on_arrival',
        gatewayOrderId: null,
        gatewayPaymentId: cashPaymentId,
        checkinPin,
        qrPayload,
        checkedInAt: null,
        emailStatus: 'pending',
        emailSentAt: null,
        emailHtmlPreview: null,
        holdExpiresAt: null,
        createdAt: nowIST,
        updatedAt: nowIST,
      };

      for (const slot of targetSlots) {
        slot.status = 'booked';
        slot.heldByUid = null;
        slot.heldUntil = null;
        slot.bookingId = bookingId;
      }

      if (isFree) {
        this.quotas.set(quotaKey, usedHours + targetSlots.length);
      } else if (cashPaymentId) {
        this.payments.set(cashPaymentId, {
          gatewayPaymentId: cashPaymentId,
          bookingId: created.id,
          uid: created.uid,
          amountInPaise: created.amountInPaise,
          currency: 'INR',
          status: 'cash_on_arrival',
          method: 'cash_at_ground',
          verifiedAt: nowIST,
        });
      }

      if (created.isOpenMatch) {
        this.openMatches.set(
          created.id,
          buildOpenMatchProjection(created, ground.isFreeCommunity)
        );
      }

      this.bookings.set(created.id, created);
      this.persistToDiskSync();
      return { ...created };
    });

    return { booking, razorpayOrder: null };
  }

  async finalizeConfirmedPayment(params: {
    bookingId: string;
    gatewayPaymentId: string;
    gatewayOrderId: string;
    amountInPaise: number;
    method: string;
    paymentStatus: 'paid' | 'sandbox_paid' | 'cash_on_arrival';
  }): Promise<Booking> {
    return this.mutex.runExclusive(() => {
      const booking = this.bookings.get(params.bookingId);
      if (!booking) throw new HttpError(404, 'Booking not found', 'BOOKING_NOT_FOUND');

      if (booking.status === 'confirmed' || booking.status === 'checked_in') {
        return { ...booking };
      }

      const nowMs = Date.now();
      const nowIST = getISTParts(nowMs).timestampIST;
      const ground = this.grounds.get(booking.groundId);

      let holdIntact =
        booking.status === 'held' && (!booking.holdExpiresAt || booking.holdExpiresAt > nowMs);
      for (const slotId of booking.slotIds) {
        const slot = this.slots.get(`${booking.groundId}::${slotId}`);
        if (!slot || slot.status !== 'held' || slot.bookingId !== booking.id) {
          holdIntact = false;
        }
      }

      if (!holdIntact) {
        booking.status = 'refund_required';
        booking.paymentStatus = 'refund_required';
        booking.gatewayPaymentId = params.gatewayPaymentId;
        booking.gatewayOrderId = params.gatewayOrderId;
        booking.updatedAt = nowIST;
        this.payments.set(params.gatewayPaymentId, {
          gatewayPaymentId: params.gatewayPaymentId,
          bookingId: booking.id,
          uid: booking.uid,
          amountInPaise: params.amountInPaise,
          currency: 'INR',
          status: 'refund_required',
          method: params.method,
          verifiedAt: nowIST,
        });
        this.adminLogs.unshift({
          id: `LOG-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
          type: 'refund_required',
          bookingId: booking.id,
          actorUid: booking.uid,
          message: `Late settlement for expired hold on ${booking.groundName} (${booking.dateIST} ${booking.startTime}). Auto-flagged for refund.`,
          createdAt: nowIST,
        });
        this.persistToDiskSync();
        return { ...booking };
      }

      for (const slotId of booking.slotIds) {
        const slot = this.slots.get(`${booking.groundId}::${slotId}`);
        if (slot) {
          slot.status = 'booked';
          slot.heldByUid = null;
          slot.heldUntil = null;
          slot.bookingId = booking.id;
        }
      }

      booking.status = 'confirmed';
      booking.paymentStatus = params.paymentStatus;
      booking.gatewayPaymentId = params.gatewayPaymentId;
      booking.gatewayOrderId = params.gatewayOrderId;
      booking.holdExpiresAt = null;
      booking.checkinPin = booking.checkinPin || generateCheckinPin();
      booking.qrPayload =
        booking.qrPayload ||
        signQrPayload({
          bookingId: booking.id,
          groundId: booking.groundId,
          dateIST: booking.dateIST,
          uid: booking.uid,
        });
      booking.updatedAt = nowIST;

      this.payments.set(params.gatewayPaymentId, {
        gatewayPaymentId: params.gatewayPaymentId,
        bookingId: booking.id,
        uid: booking.uid,
        amountInPaise: params.amountInPaise,
        currency: 'INR',
        status:
          params.paymentStatus === 'cash_on_arrival'
            ? 'cash_on_arrival'
            : params.paymentStatus === 'sandbox_paid'
              ? 'sandbox_paid'
              : 'captured',
        method: params.method,
        verifiedAt: nowIST,
      });

      if (booking.isOpenMatch) {
        this.openMatches.set(
          booking.id,
          buildOpenMatchProjection(booking, Boolean(ground?.isFreeCommunity))
        );
      }

      this.persistToDiskSync();
      return { ...booking };
    });
  }

  async claimEmailSend(bookingId: string): Promise<boolean> {
    return this.mutex.runExclusive(() => {
      const booking = this.bookings.get(bookingId);
      if (!booking || booking.emailSentAt !== null || this.emailClaimed.has(bookingId)) {
        return false;
      }
      this.emailClaimed.add(bookingId);
      return true;
    });
  }

  async saveEmailResult(
    bookingId: string,
    emailStatus: EmailStatus,
    emailHtmlPreview: string
  ): Promise<Booking | null> {
    return this.mutex.runExclusive(() => {
      const booking = this.bookings.get(bookingId);
      if (!booking) return null;
      booking.emailStatus = emailStatus;
      booking.emailSentAt = getISTParts().timestampIST;
      booking.emailHtmlPreview = emailHtmlPreview;
      booking.updatedAt = getISTParts().timestampIST;
      this.persistToDiskSync();
      return { ...booking };
    });
  }

  async markBookingEmailSent(bookingId: string, uid: string): Promise<Booking | null> {
    return this.mutex.runExclusive(() => {
      const booking = this.bookings.get(bookingId);
      if (!booking || booking.uid !== uid) return null;
      booking.emailStatus = 'sent';
      booking.emailSentAt = getISTParts().timestampIST;
      booking.updatedAt = getISTParts().timestampIST;
      this.persistToDiskSync();
      return { ...booking };
    });
  }

  async getBookingById(bookingId: string): Promise<Booking | null> {
    return this.mutex.runExclusive(() => {
      const b = this.bookings.get(bookingId);
      return b ? { ...b } : null;
    });
  }

  async listUserBookings(uid: string): Promise<Booking[]> {
    return this.mutex.runExclusive(() => {
      this.releaseExpiredHoldsUnlocked();
      return Array.from(this.bookings.values())
        .filter((b) => b.uid === uid)
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
        .map((b) => ({ ...b }));
    });
  }

  async cancelBooking(
    authUser: AuthUserContext,
    bookingId: string
  ): Promise<CancelBookingResult> {
    return this.mutex.runExclusive(() => {
      const booking = this.bookings.get(bookingId);
      if (!booking) throw new HttpError(404, 'Booking not found', 'BOOKING_NOT_FOUND');
      if (booking.uid !== authUser.uid && !authUser.isAdmin) {
        throw new HttpError(403, 'You can only cancel your own bookings', 'FORBIDDEN');
      }
      const check = canCancelBooking(booking);
      if (!check.allowed) {
        throw new HttpError(400, check.reason || 'Booking cannot be cancelled', 'CANCEL_BLOCKED');
      }

      const nowIST = getISTParts().timestampIST;
      const wasConfirmedFree = booking.status === 'confirmed' && booking.amountInRupees === 0;

      booking.status = 'cancelled';
      booking.holdExpiresAt = null;
      booking.updatedAt = nowIST;

      const waitlistEmails = new Set<string>();
      for (const slotId of booking.slotIds) {
        const slot = this.slots.get(`${booking.groundId}::${slotId}`);
        if (slot && slot.bookingId === booking.id) {
          slot.status = 'available';
          slot.heldByUid = null;
          slot.heldUntil = null;
          slot.bookingId = null;
        }
        const wlKey = `${booking.groundId}_${slotId}`;
        const subs = this.waitlists.get(wlKey) || [];
        for (const sub of subs) waitlistEmails.add(sub.email);
        if (subs.length > 0) {
          this.waitlists.delete(wlKey);
          if (slot) slot.waitlistCount = 0;
        }
      }

      if (wasConfirmedFree) {
        const quotaKey = `${booking.uid}_${booking.dateIST}`;
        const prev = this.quotas.get(quotaKey) || 0;
        this.quotas.set(quotaKey, Math.max(0, prev - booking.hours));
      }

      this.openMatches.delete(booking.id);

      if (waitlistEmails.size > 0) {
        this.adminLogs.unshift({
          id: `LOG-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
          type: 'waitlist_notify',
          bookingId: booking.id,
          actorUid: authUser.uid,
          message: `Notified ${waitlistEmails.size} waitlisted player(s) for reopened slot at ${booking.groundName} (${booking.dateIST} ${booking.startTime}).`,
          createdAt: nowIST,
        });
      }

      this.persistToDiskSync();
      return { booking: { ...booking }, waitlistEmails: Array.from(waitlistEmails) };
    });
  }

  async joinWaitlist(
    authUser: AuthUserContext,
    groundId: string,
    slotId: string
  ): Promise<{ position: number }> {
    return this.mutex.runExclusive(() => {
      const slot = this.slots.get(`${groundId}::${slotId}`);
      if (!slot) throw new HttpError(404, 'Slot not found', 'SLOT_NOT_FOUND');
      if (slot.status === 'available') {
        throw new HttpError(400, 'This slot is currently available to book directly', 'SLOT_AVAILABLE');
      }
      const wlKey = `${groundId}_${slotId}`;
      const list = this.waitlists.get(wlKey) || [];
      const existingIdx = list.findIndex((item) => item.uid === authUser.uid);
      if (existingIdx >= 0) return { position: existingIdx + 1 };
      list.push({ uid: authUser.uid, email: authUser.email });
      this.waitlists.set(wlKey, list);
      slot.waitlistCount = list.length;
      this.persistToDiskSync();
      return { position: list.length };
    });
  }

  async listOpenMatches(viewerUid?: string, sport?: string): Promise<OpenMatchPublic[]> {
    await this.ensureSeedDataAndRollingSlots();
    return this.mutex.runExclusive(() => {
      const today = getTodayIST();
      const results: OpenMatchPublic[] = [];
      for (const booking of this.bookings.values()) {
        if (booking.status !== 'confirmed' || !booking.isOpenMatch) continue;
        if (booking.dateIST < today) continue;
        if (sport && sport !== 'All' && booking.sport.toLowerCase() !== sport.toLowerCase()) {
          continue;
        }
        const ground = this.grounds.get(booking.groundId);
        results.push(
          buildOpenMatchProjection(booking, Boolean(ground?.isFreeCommunity), viewerUid)
        );
      }
      return results.sort((a, b) =>
        `${a.dateIST}_${a.startTime}`.localeCompare(`${b.dateIST}_${b.startTime}`)
      );
    });
  }

  async joinOpenMatch(authUser: AuthUserContext, bookingId: string): Promise<OpenMatchPublic> {
    return this.mutex.runExclusive(() => {
      const booking = this.bookings.get(bookingId);
      if (!booking || booking.status !== 'confirmed' || !booking.isOpenMatch) {
        throw new HttpError(404, 'Open match not found', 'OPEN_MATCH_NOT_FOUND');
      }
      const ground = this.grounds.get(booking.groundId);
      const already = booking.joinedPlayers.some((p) => p.uid === authUser.uid);
      if (already) {
        return buildOpenMatchProjection(booking, Boolean(ground?.isFreeCommunity), authUser.uid);
      }
      if (booking.joinedPlayers.length >= booking.maxPlayers) {
        throw new HttpError(409, 'This open match is already full', 'MATCH_FULL');
      }
      const user = this.users.get(authUser.uid);
      booking.joinedPlayers.push({
        uid: authUser.uid,
        displayName: getFirstName(user?.fullName || authUser.displayName || 'Player'),
      });
      booking.updatedAt = getISTParts().timestampIST;
      const projection = buildOpenMatchProjection(
        booking,
        Boolean(ground?.isFreeCommunity),
        authUser.uid
      );
      this.openMatches.set(booking.id, projection);
      this.persistToDiskSync();
      return projection;
    });
  }

  async createIssue(authUser: AuthUserContext, input: CreateIssueInput): Promise<GroundIssue> {
    return this.mutex.runExclusive(() => {
      const ground = this.grounds.get(input.groundId);
      if (!ground) throw new HttpError(404, 'Ground not found', 'GROUND_NOT_FOUND');
      const user = this.users.get(authUser.uid);
      const issue: GroundIssue = {
        id: `ISS-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        uid: authUser.uid,
        reporterName: user?.fullName || authUser.email,
        groundId: ground.id,
        groundName: ground.name,
        category: input.category,
        description: input.description,
        status: 'open',
        createdAt: getISTParts().timestampIST,
      };
      this.issues.set(issue.id, issue);
      this.persistToDiskSync();
      return { ...issue };
    });
  }

  async getAdminOverview(): Promise<AdminOverviewResponse> {
    await this.ensureSeedDataAndRollingSlots();
    return this.mutex.runExclusive(() => {
      this.releaseExpiredHoldsUnlocked();
      const customers = Array.from(this.users.values()).sort((a, b) =>
        a.createdAt < b.createdAt ? 1 : -1
      );
      const bookings = Array.from(this.bookings.values()).sort((a, b) =>
        a.createdAt < b.createdAt ? 1 : -1
      );
      const payments = Array.from(this.payments.values()).sort((a, b) =>
        a.verifiedAt < b.verifiedAt ? 1 : -1
      );
      const refundAlerts = bookings.filter((b) => b.status === 'refund_required');
      const issues = Array.from(this.issues.values()).sort((a, b) =>
        a.createdAt < b.createdAt ? 1 : -1
      );
      const grounds = Array.from(this.grounds.values());
      const { sdgMetrics, busyHourHeatmap } = computeSdgAndHeatmap(
        bookings,
        grounds,
        customers,
        this.slots
      );

      // Build unified real-time user session list covering every registered user
      const sessionMap = new Map<string, UserAuthSession>();
      for (const u of customers) {
        const recorded = this.userSessions.get(u.uid);
        if (recorded) {
          sessionMap.set(u.uid, {
            ...recorded,
            fullName: u.fullName || recorded.fullName,
            email: u.email || recorded.email,
            phone: u.phone || recorded.phone,
            isBanned: Boolean(u.isBanned),
            noShowCount: Number(u.noShowCount || 0),
          });
        } else {
          const acc = this.accounts.get(u.uid);
          sessionMap.set(u.uid, {
            uid: u.uid,
            fullName: u.fullName || u.email || 'Player',
            email: u.email || '',
            phone: u.phone || '',
            authProvider: u.authProvider || (acc?.isAdmin ? 'admin' : 'credentials'),
            isAdmin: Boolean(acc?.isAdmin || u.authProvider === 'admin'),
            isBanned: Boolean(u.isBanned),
            noShowCount: Number(u.noShowCount || 0),
            sessionStatus: 'logged_out',
            lastLoginAt: u.updatedAt || u.createdAt || null,
            lastLogoutAt: null,
            lastSeenAt: u.updatedAt || u.createdAt || null,
            loginCount: u.updatedAt || u.createdAt ? 1 : 0,
          });
        }
      }
      for (const s of this.userSessions.values()) {
        if (!sessionMap.has(s.uid)) {
          sessionMap.set(s.uid, { ...s });
        }
      }
      const userSessions = Array.from(sessionMap.values()).sort((a, b) => {
        if (a.sessionStatus !== b.sessionStatus) {
          return a.sessionStatus === 'logged_in' ? -1 : 1;
        }
        const tA = a.lastSeenAt || a.lastLoginAt || '';
        const tB = b.lastSeenAt || b.lastLoginAt || '';
        return tA < tB ? 1 : -1;
      });

      return {
        customers,
        userSessions,
        loginEvents: this.loginEvents.slice(0, 100),
        bookings,
        payments,
        refundAlerts,
        issues,
        grounds,
        busyHourHeatmap,
        sdgMetrics,
        logs: this.adminLogs.slice(0, 50),
        mode: SERVER_CONFIG.mode,
        timestampIST: getISTParts().timestampIST,
      };
    });
  }

  async isUserBanned(uid: string): Promise<boolean> {
    return this.mutex.runExclusive(() => {
      const user = this.users.get(uid);
      return Boolean(user?.isBanned);
    });
  }

  async setUserBanStatus(
    actor: AuthUserContext,
    targetUid: string,
    isBanned: boolean,
    reason?: string
  ): Promise<UserProfile> {
    return this.mutex.runExclusive(() => {
      if (targetUid === actor.uid) {
        throw new HttpError(400, 'Administrators cannot suspend their own account.', 'SELF_BAN_FORBIDDEN');
      }
      const existing = this.users.get(targetUid);
      if (!existing) {
        throw new HttpError(404, 'Customer account not found.', 'USER_NOT_FOUND');
      }
      const acc = this.accounts.get(targetUid);
      if (existing.role === 'admin' || acc?.isAdmin || existing.authProvider === 'admin') {
        throw new HttpError(403, 'Admin accounts cannot be suspended from the directory.', 'ADMIN_BAN_FORBIDDEN');
      }

      const now = getISTParts().timestampIST;
      const updated: UserProfile = {
        ...existing,
        isBanned,
        noShowCount: Number(existing.noShowCount || 0),
        tokenVersion: (existing.tokenVersion || 1) + (isBanned ? 1 : 0),
        updatedAt: now,
      };
      this.users.set(targetUid, updated);

      if (isBanned) {
        const session = this.userSessions.get(targetUid);
        if (session) {
          this.userSessions.set(targetUid, {
            ...session,
            isBanned: true,
            sessionStatus: 'logged_out',
            lastLogoutAt: now,
            lastSeenAt: now,
          });
        }
      } else {
        const session = this.userSessions.get(targetUid);
        if (session) {
          this.userSessions.set(targetUid, { ...session, isBanned: false });
        }
      }

      const label = updated.email || updated.phone || updated.uid;
      this.adminLogs.unshift({
        id: `log-${crypto.randomBytes(4).toString('hex')}`,
        type: 'user_ban',
        actorUid: actor.uid,
        message: `${isBanned ? 'Suspended' : 'Unsuspended'} account ${updated.fullName || label} (${label})${reason ? ` — ${reason}` : ''}`,
        createdAt: now,
      });
      this.persistToDiskSync();
      return { ...updated };
    });
  }

  async recordAdminLog(entry: Omit<AdminLog, 'id' | 'createdAt'>): Promise<AdminLog> {
    return this.mutex.runExclusive(() => {
      const log: AdminLog = {
        id: `log-${crypto.randomBytes(4).toString('hex')}`,
        ...entry,
        createdAt: getISTParts().timestampIST,
      };
      this.adminLogs.unshift(log);
      this.persistToDiskSync();
      return log;
    });
  }

  async createGround(actor: AuthUserContext, input: CreateGroundInput): Promise<Ground> {
    return this.mutex.runExclusive(() => {
      const now = getISTParts().timestampIST;
      const id = `ground-${crypto.randomBytes(4).toString('hex')}`;
      const ground: Ground = {
        id,
        name: input.name,
        nameMap: {
          en: input.name,
          kn: input.nameKn?.trim() || input.name,
          hi: input.nameHi?.trim() || input.name,
        },
        city: input.city,
        area: input.area,
        address: input.address,
        distanceKm: input.distanceKm,
        coordinates: { lat: input.lat, lng: input.lng },
        sportTypes: input.sportTypes,
        pricePerHour: input.pricePerHour,
        isFreeCommunity: input.pricePerHour === 0,
        amenities: input.amenities,
        imageUrl:
          input.imageUrl || '/src/assets/images/ground_koramangala_cricket_1796404664825.jpg',
        rating: 4.7,
        isActive: true,
        latestConditionPulse: {
          status: 'playable',
          updatedByUid: actor.uid,
          updatedByName: 'Admin',
          updatedAt: now,
        },
        createdAt: now,
      };
      this.grounds.set(id, ground);
      for (const dateIST of getRollingISTDates(7)) {
        for (const slot of buildDaySlots(id, dateIST, ground.isFreeCommunity)) {
          this.slots.set(`${id}::${slot.id}`, slot);
        }
      }
      this.adminLogs.unshift({
        id: `LOG-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        type: 'ground_update',
        actorUid: actor.uid,
        message: `Added new sports ground "${ground.name}" (${ground.area}).`,
        createdAt: now,
      });
      this.persistToDiskSync();
      return { ...ground };
    });
  }

  async updateGround(
    actor: AuthUserContext,
    groundId: string,
    input: UpdateGroundInput
  ): Promise<Ground> {
    return this.mutex.runExclusive(() => {
      const ground = this.grounds.get(groundId);
      if (!ground) throw new HttpError(404, 'Ground not found', 'GROUND_NOT_FOUND');
      if (input.name !== undefined) {
        ground.name = input.name;
        ground.nameMap.en = input.name;
      }
      if (input.nameKn !== undefined && input.nameKn.trim()) ground.nameMap.kn = input.nameKn.trim();
      if (input.nameHi !== undefined && input.nameHi.trim()) ground.nameMap.hi = input.nameHi.trim();
      if (input.area !== undefined) ground.area = input.area;
      if (input.address !== undefined) ground.address = input.address;
      if (input.city !== undefined) ground.city = input.city;
      if (input.distanceKm !== undefined) ground.distanceKm = input.distanceKm;
      if (input.sportTypes !== undefined) ground.sportTypes = input.sportTypes;
      if (input.pricePerHour !== undefined) {
        ground.pricePerHour = input.pricePerHour;
        ground.isFreeCommunity = input.pricePerHour === 0;
      }
      if (input.amenities !== undefined) ground.amenities = input.amenities;
      if (input.isActive !== undefined) ground.isActive = input.isActive;
      if (input.imageUrl !== undefined) ground.imageUrl = input.imageUrl;

      this.adminLogs.unshift({
        id: `LOG-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        type: 'ground_update',
        actorUid: actor.uid,
        message: `Updated venue details for "${ground.name}".`,
        createdAt: getISTParts().timestampIST,
      });
      this.persistToDiskSync();
      return { ...ground };
    });
  }

  async toggleSlotMaintenance(
    actor: AuthUserContext,
    groundId: string,
    slotId: string,
    maintenance: boolean,
    reason?: string
  ): Promise<GroundSlot> {
    const dateIST = slotId.slice(0, 10);
    await this.ensureSeedDataAndRollingSlots(dateIST);
    return this.mutex.runExclusive(() => {
      const slot = this.slots.get(`${groundId}::${slotId}`);
      if (!slot) throw new HttpError(404, 'Slot not found', 'SLOT_NOT_FOUND');
      if (maintenance && slot.status === 'booked') {
        throw new HttpError(
          409,
          'Cannot lock an already booked slot for maintenance without cancelling the booking first.',
          'SLOT_BOOKED'
        );
      }
      slot.status = maintenance ? 'maintenance' : 'available';
      slot.heldByUid = null;
      slot.heldUntil = null;
      slot.bookingId = null;

      this.adminLogs.unshift({
        id: `LOG-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        type: 'maintenance',
        actorUid: actor.uid,
        message: `${maintenance ? 'Locked' : 'Reopened'} slot ${slotId} on ${groundId}${reason ? ` (${reason})` : ''}.`,
        createdAt: getISTParts().timestampIST,
      });
      this.persistToDiskSync();
      return { ...slot };
    });
  }

  async verifyAdminCheckin(
    actor: AuthUserContext,
    input: { qrPayload?: string; bookingId?: string; checkinPin?: string }
  ): Promise<Booking> {
    return this.mutex.runExclusive(() => {
      let targetBookingId = input.bookingId?.trim();
      if (input.qrPayload) {
        const verified = verifyQrPayload(input.qrPayload);
        if (!verified.valid || !verified.bookingId) {
          throw new HttpError(400, 'Invalid or tampered QR ticket signature', 'INVALID_QR');
        }
        targetBookingId = verified.bookingId;
      }

      if (!targetBookingId) {
        throw new HttpError(400, 'Booking ID or valid QR payload required', 'INVALID_INPUT');
      }

      const booking = this.bookings.get(targetBookingId);
      if (!booking) throw new HttpError(404, 'Booking not found', 'BOOKING_NOT_FOUND');

      if (!input.qrPayload && booking.checkinPin !== input.checkinPin) {
        throw new HttpError(400, 'Incorrect 4-digit caretaker gate PIN', 'INVALID_PIN');
      }

      if (booking.status === 'cancelled' || booking.status === 'refund_required') {
        throw new HttpError(400, `Cannot check in a ${booking.status} booking`, 'INVALID_STATUS');
      }
      if (booking.status === 'held') {
        throw new HttpError(400, 'Payment is still pending for this booking', 'PAYMENT_PENDING');
      }
      if (booking.status === 'checked_in') {
        throw new HttpError(
          409,
          `Booking ${booking.id} was already checked in at ${booking.checkedInAt || 'an earlier time'}. Duplicate check-in rejected.`,
          'ALREADY_CHECKED_IN'
        );
      }

      const nowIST = getISTParts().timestampIST;
      booking.status = 'checked_in';
      booking.checkedInAt = nowIST;
      booking.updatedAt = nowIST;

      this.adminLogs.unshift({
        id: `LOG-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        type: 'checkin',
        bookingId: booking.id,
        actorUid: actor.uid,
        message: `Checked in ${booking.userName} at ${booking.groundName} (${booking.startTime} IST).`,
        createdAt: nowIST,
      });

      this.persistToDiskSync();
      return { ...booking };
    });
  }
}
