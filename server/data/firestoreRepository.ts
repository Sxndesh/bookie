import crypto from 'crypto';
import { applicationDefault, cert, getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import {
  canCancelBooking,
  computeBookingPricing,
  DAILY_FREE_HOURS_LIMIT,
  findOverlappingBooking,
  getFirstName,
  getISTParts,
  getRollingISTDates,
  getTodayIST,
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

interface StoredFirestoreUser extends UserProfile {
  passwordHash?: string;
}

function sanitizeUserProfile(raw: StoredFirestoreUser): UserProfile {
  const { passwordHash: _strip, ...safeProfile } = raw;
  return {
    ...safeProfile,
    isBanned: Boolean(safeProfile.isBanned),
    noShowCount: Number(safeProfile.noShowCount || 0),
  };
}

function makeEmailLockId(email: string): string {
  const digest = crypto.createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 32);
  return `email_${digest}`;
}

function makePhoneLockId(phone: string): string {
  return `phone_${phone}`;
}

function timingSafeStringMatch(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

function initFirebaseAdmin(): Firestore {
  const app =
    getApps().length > 0
      ? getApp()
      : (() => {
          const credConfig = SERVER_CONFIG.firebaseCredential;
          if (credConfig?.type === 'service_account') {
            return initializeApp({
              credential: cert({
                projectId: credConfig.projectId,
                clientEmail: credConfig.clientEmail,
                privateKey: credConfig.privateKey,
              }),
              projectId: credConfig.projectId,
            });
          }
          return initializeApp({
            credential: applicationDefault(),
            projectId: SERVER_CONFIG.firebaseProjectId || undefined,
          });
        })();

  return SERVER_CONFIG.firebaseDatabaseId
    ? getFirestore(app, SERVER_CONFIG.firebaseDatabaseId)
    : getFirestore(app);
}

export class FirestoreRepository implements BookieRepository {
  private readonly db: Firestore;
  private readonly seededDates = new Set<string>();
  private groundsEnsured = false;
  private inFlightSeed: Promise<void> | null = null;
  private lastHealthCheckAt = 0;
  private lastHealthStatus = false;

  constructor() {
    this.db = initFirebaseAdmin();
  }

  async checkConnection(): Promise<boolean> {
    const now = Date.now();
    if (now - this.lastHealthCheckAt < 30_000) {
      return this.lastHealthStatus;
    }
    try {
      await this.db.collection('grounds').limit(1).get();
      this.lastHealthStatus = true;
      this.lastHealthCheckAt = now;
      return true;
    } catch (err) {
      console.warn('[bookie] Firestore health ping failed:', (err as Error).message);
      this.lastHealthStatus = false;
      this.lastHealthCheckAt = now;
      return false;
    }
  }

  private async commitChunked(
    ops: Array<{ ref: FirebaseFirestore.DocumentReference; data: Record<string, unknown>; merge?: boolean }>
  ): Promise<void> {
    const CHUNK = 400;
    for (let i = 0; i < ops.length; i += CHUNK) {
      const batch = this.db.batch();
      for (const op of ops.slice(i, i + CHUNK)) {
        if (op.merge) {
          batch.set(op.ref, op.data, { merge: true });
        } else {
          batch.set(op.ref, op.data);
        }
      }
      await batch.commit();
    }
  }

  private async createSlotsIfMissing(
    groundId: string,
    dateIST: string,
    isFreeCommunity: boolean
  ): Promise<void> {
    const slotsCol = this.db.collection('grounds').doc(groundId).collection('slots');
    const sentinelSnap = await slotsCol.doc(`${dateIST}_0600`).get();
    if (sentinelSnap.exists) return;

    const slots = buildDaySlots(groundId, dateIST, isFreeCommunity);
    // Use create() per doc inside a batch or skip ALREADY_EXISTS so concurrent cold starts never overwrite booked slots
    await Promise.all(
      slots.map(async (slot) => {
        try {
          await slotsCol.doc(slot.id).create(slot as unknown as Record<string, unknown>);
        } catch (err) {
          const code = (err as { code?: number | string }).code;
          if (code !== 6 && code !== 'ALREADY_EXISTS') {
            throw err;
          }
        }
      })
    );
  }

  async ensureSeedDataAndRollingSlots(targetDateIST?: string): Promise<void> {
    if (this.inFlightSeed) {
      await this.inFlightSeed;
    }
    const run = async () => {
      if (!this.groundsEnsured) {
        const snap = await this.db.collection('grounds').limit(1).get();
        if (snap.empty) {
          const seedGrounds = buildSeedGrounds();
          await Promise.all(
            seedGrounds.map(async (g) => {
              try {
                await this.db
                  .collection('grounds')
                  .doc(g.id)
                  .create(g as unknown as Record<string, unknown>);
              } catch (err) {
                const code = (err as { code?: number | string }).code;
                if (code !== 6 && code !== 'ALREADY_EXISTS') {
                  throw err;
                }
              }
            })
          );
        }
        this.groundsEnsured = true;
      }

      const dates = new Set(getRollingISTDates(7));
      if (targetDateIST) dates.add(targetDateIST);
      const missingDates = Array.from(dates).filter((d) => !this.seededDates.has(d));
      if (missingDates.length === 0) return;

      const groundsSnap = await this.db.collection('grounds').where('isActive', '==', true).get();
      const grounds = groundsSnap.docs.map((d) => d.data() as Ground);

      for (const dateIST of missingDates) {
        await Promise.all(
          grounds.map((ground) =>
            this.createSlotsIfMissing(ground.id, dateIST, ground.isFreeCommunity)
          )
        );
        this.seededDates.add(dateIST);
      }
    };

    this.inFlightSeed = run().finally(() => {
      this.inFlightSeed = null;
    });
    await this.inFlightSeed;
  }

  async getOrCreateUser(authUser: AuthUserContext): Promise<UserProfile> {
    const ref = this.db.collection('users').doc(authUser.uid);
    const snap = await ref.get();
    if (snap.exists) return sanitizeUserProfile(snap.data() as StoredFirestoreUser);
    const now = getISTParts().timestampIST;
    const profile: UserProfile = {
      uid: authUser.uid,
      email: authUser.email,
      emailVerified: authUser.emailVerified,
      fullName: authUser.displayName || '',
      phone: authUser.phone || '',
      preferredLang: 'en',
      isProfileComplete: false,
      role: authUser.isAdmin ? 'admin' : 'player',
      createdAt: now,
      updatedAt: now,
    };
    await ref.set(profile);
    return profile;
  }

  async updateUserProfile(
    authUser: AuthUserContext,
    input: UpdateProfileInput
  ): Promise<UserProfile> {
    const ref = this.db.collection('users').doc(authUser.uid);
    const snap = await ref.get();
    const now = getISTParts().timestampIST;
    const existing = snap.exists ? (snap.data() as UserProfile) : null;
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
    await ref.set(updated, { merge: true });
    return updated;
  }

  async getDailyFreeHoursUsed(uid: string, dateIST: string): Promise<number> {
    const snap = await this.db.collection('userQuotas').doc(`${uid}_${dateIST}`).get();
    if (!snap.exists) return 0;
    return Number((snap.data() as { hoursUsed?: number }).hoursUsed || 0);
  }

  async listGrounds(filters: {
    sport?: string;
    search?: string;
    includeInactive?: boolean;
  }): Promise<Ground[]> {
    await this.ensureSeedDataAndRollingSlots();
    const query = filters.includeInactive
      ? this.db.collection('grounds')
      : this.db.collection('grounds').where('isActive', '==', true);
    const snap = await query.get();
    let list = snap.docs.map((d) => d.data() as Ground);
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
          (g.nameMap.kn || '').toLowerCase().includes(q) ||
          (g.nameMap.hi || '').toLowerCase().includes(q)
      );
    }
    return list.sort((a, b) => a.distanceKm - b.distanceKm);
  }

  async getGroundById(groundId: string): Promise<Ground | null> {
    const snap = await this.db.collection('grounds').doc(groundId).get();
    return snap.exists ? (snap.data() as Ground) : null;
  }

  async getGroundSlots(
    groundId: string,
    dateIST: string
  ): Promise<{ ground: Ground; slots: GroundSlot[] }> {
    await this.ensureSeedDataAndRollingSlots(dateIST);
    const groundSnap = await this.db.collection('grounds').doc(groundId).get();
    if (!groundSnap.exists) throw new HttpError(404, 'Ground not found', 'GROUND_NOT_FOUND');
    const ground = groundSnap.data() as Ground;
    const slotsSnap = await this.db
      .collection('grounds')
      .doc(groundId)
      .collection('slots')
      .where('dateIST', '==', dateIST)
      .orderBy('startTime', 'asc')
      .get();

    const nowMs = Date.now();
    const expiredOps: Array<{
      ref: FirebaseFirestore.DocumentReference;
      data: Record<string, unknown>;
      merge: boolean;
    }> = [];
    const slots: GroundSlot[] = [];

    for (const doc of slotsSnap.docs) {
      const slot = doc.data() as GroundSlot;
      if (slot.status === 'held' && slot.heldUntil !== null && slot.heldUntil <= nowMs) {
        const released: GroundSlot = {
          ...slot,
          status: 'available',
          heldByUid: null,
          heldUntil: null,
          bookingId: null,
        };
        expiredOps.push({
          ref: doc.ref,
          data: { status: 'available', heldByUid: null, heldUntil: null, bookingId: null },
          merge: true,
        });
        slots.push(released);
      } else {
        slots.push(slot);
      }
    }

    if (expiredOps.length > 0) await this.commitChunked(expiredOps);
    return { ground, slots };
  }

  async updateGroundCondition(
    groundId: string,
    status: ConditionPulseStatus,
    actor: AuthUserContext
  ): Promise<Ground> {
    const ref = this.db.collection('grounds').doc(groundId);
    const snap = await ref.get();
    if (!snap.exists) throw new HttpError(404, 'Ground not found', 'GROUND_NOT_FOUND');
    const user = await this.getOrCreateUser(actor);
    const pulse = {
      status,
      updatedByUid: actor.uid,
      updatedByName: getFirstName(user.fullName || 'Player'),
      updatedAt: getISTParts().timestampIST,
    };
    await ref.update({ latestConditionPulse: pulse });
    return { ...(snap.data() as Ground), latestConditionPulse: pulse };
  }

  async holdBooking(
    authUser: AuthUserContext,
    input: HoldBookingInput,
    orderFactory: (amountInPaise: number, bookingId: string) => Promise<OrderFactoryResult>
  ) {
    await this.ensureSeedDataAndRollingSlots(input.dateIST);
    const uniqueSlotIds = Array.from(new Set(input.slotIds)).sort();
    const user = await this.getOrCreateUser(authUser);
    if (user.isBanned) {
      throw new HttpError(403, 'Account suspended', 'ACCOUNT_SUSPENDED');
    }

    const txResult = await this.db.runTransaction(async (tx) => {
      const groundRef = this.db.collection('grounds').doc(input.groundId);
      const quotaRef = this.db.collection('userQuotas').doc(`${authUser.uid}_${input.dateIST}`);
      const userRef = this.db.collection('users').doc(authUser.uid);
      const slotRefs = uniqueSlotIds.map((id) => groundRef.collection('slots').doc(id));
      const userBookingsQuery = this.db.collection('bookings').where('uid', '==', authUser.uid);

      // Batched reads inside Firestore transaction for strict atomicity
      const [[groundSnap, quotaSnap, userSnap, ...slotSnaps], userBookingsSnap] = await Promise.all([
        tx.getAll(groundRef, quotaRef, userRef, ...slotRefs),
        tx.get(userBookingsQuery),
      ]);

      if (userSnap.exists && Boolean((userSnap.data() as StoredFirestoreUser).isBanned)) {
        throw new HttpError(403, 'Account suspended', 'ACCOUNT_SUSPENDED');
      }

      if (!groundSnap.exists) throw new HttpError(404, 'Venue not found', 'GROUND_NOT_FOUND');
      const ground = groundSnap.data() as Ground;
      if (!ground.isActive) throw new HttpError(404, 'Venue is inactive', 'GROUND_INACTIVE');
      if (!ground.sportTypes.includes(input.sport)) {
        throw new HttpError(400, `${input.sport} is not offered at this venue`, 'INVALID_SPORT');
      }

      const nowMs = Date.now();
      const existingUserBookings = userBookingsSnap.docs.map((d) => d.data() as Booking);
      const overlapping = findOverlappingBooking(
        existingUserBookings,
        input.dateIST,
        uniqueSlotIds,
        nowMs
      );
      if (overlapping) {
        throw new HttpError(
          409,
          `You already have a booking (${overlapping.groundName}, ${overlapping.startTime}–${overlapping.endTime} IST) overlapping this time slot.`,
          'OVERLAPPING_SLOT_BOOKING'
        );
      }

      const activeUnpaidCount = existingUserBookings.filter((b) =>
        isUnpaidUpcomingBooking(b, nowMs)
      ).length;
      if (activeUnpaidCount >= MAX_ACTIVE_UPCOMING_UNPAID_BOOKINGS) {
        throw new HttpError(
          409,
          `Anti-hoarding limit reached: You can hold at most ${MAX_ACTIVE_UPCOMING_UNPAID_BOOKINGS} active upcoming unpaid bookings across all grounds. Check in or cancel an existing booking first.`,
          'ACTIVE_UNPAID_LIMIT_EXCEEDED'
        );
      }

      const targetSlots: GroundSlot[] = [];
      for (const snap of slotSnaps) {
        if (!snap.exists) throw new HttpError(404, 'Requested slot does not exist', 'SLOT_NOT_FOUND');
        const slot = snap.data() as GroundSlot;
        const isExpiredHold =
          slot.status === 'held' && slot.heldUntil !== null && slot.heldUntil <= nowMs;
        if (isSlotInPastIST(slot.dateIST, slot.startTime, nowMs)) {
          throw new HttpError(400, `Slot ${slot.startTime} IST has already started`, 'PAST_SLOT');
        }
        if (slot.status !== 'available' && !isExpiredHold) {
          throw new HttpError(409, `Slot ${slot.startTime} is already ${slot.status}.`, 'SLOT_CONFLICT');
        }
        targetSlots.push(slot);
      }

      const usedHours = quotaSnap.exists
        ? Number((quotaSnap.data() as { hoursUsed?: number }).hoursUsed || 0)
        : 0;
      const isFree = ground.isFreeCommunity || ground.pricePerHour === 0;
      if (isFree && usedHours + targetSlots.length > DAILY_FREE_HOURS_LIMIT) {
        throw new HttpError(
          409,
          `Daily free quota exceeded (${usedHours}/${DAILY_FREE_HOURS_LIMIT} hrs used).`,
          'QUOTA_EXCEEDED'
        );
      }

      targetSlots.sort((a, b) => a.hour - b.hour);
      const pricing = computeBookingPricing(
        ground.pricePerHour,
        targetSlots.length,
        input.isOpenMatch ? input.maxPlayers : 1
      );
      const nowIST = getISTParts(nowMs).timestampIST;
      const bookingId = `BK-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      const cashPaymentId = isFree ? null : `cash_${crypto.randomBytes(5).toString('hex')}`;
      const checkinPin = generateCheckinPin();
      const qrPayload = signQrPayload({
        bookingId,
        groundId: ground.id,
        dateIST: input.dateIST,
        uid: authUser.uid,
      });

      const booking: Booking = {
        id: bookingId,
        uid: authUser.uid,
        userName: user.fullName || authUser.displayName || 'Player',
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
        joinedPlayers: [{ uid: authUser.uid, displayName: getFirstName(user.fullName || 'Host') }],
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

      slotRefs.forEach((slotRef) => {
        tx.update(slotRef, {
          status: 'booked',
          heldByUid: null,
          heldUntil: null,
          bookingId,
        });
      });

      tx.set(this.db.collection('bookings').doc(bookingId), booking);

      if (isFree) {
        tx.set(quotaRef, { hoursUsed: usedHours + targetSlots.length, updatedAt: nowIST }, { merge: true });
      } else if (cashPaymentId) {
        tx.set(this.db.collection('payments').doc(cashPaymentId), {
          gatewayPaymentId: cashPaymentId,
          bookingId,
          uid: authUser.uid,
          amountInPaise: pricing.amountInPaise,
          currency: 'INR',
          status: 'cash_on_arrival',
          method: 'cash_at_ground',
          verifiedAt: nowIST,
        });
      }

      if (booking.isOpenMatch) {
        tx.set(
          this.db.collection('openMatches').doc(bookingId),
          buildOpenMatchProjection(booking, ground.isFreeCommunity)
        );
      }

      return { booking };
    });

    return { booking: txResult.booking, razorpayOrder: null };
  }

  async finalizeConfirmedPayment(params: {
    bookingId: string;
    gatewayPaymentId: string;
    gatewayOrderId: string;
    amountInPaise: number;
    method: string;
    paymentStatus: 'paid' | 'sandbox_paid' | 'cash_on_arrival';
  }): Promise<Booking> {
    return this.db.runTransaction(async (tx) => {
      const bookingRef = this.db.collection('bookings').doc(params.bookingId);
      const bookingSnap = await tx.get(bookingRef);
      if (!bookingSnap.exists) throw new HttpError(404, 'Booking not found', 'BOOKING_NOT_FOUND');
      const booking = bookingSnap.data() as Booking;
      if (booking.status === 'confirmed' || booking.status === 'checked_in') {
        return booking;
      }

      const groundRef = this.db.collection('grounds').doc(booking.groundId);
      const slotRefs = booking.slotIds.map((id) => groundRef.collection('slots').doc(id));
      const [groundSnap, ...slotSnaps] = await tx.getAll(groundRef, ...slotRefs);
      const ground = groundSnap.exists ? (groundSnap.data() as Ground) : null;

      const nowMs = Date.now();
      const nowIST = getISTParts(nowMs).timestampIST;
      let holdIntact =
        booking.status === 'held' && (!booking.holdExpiresAt || booking.holdExpiresAt > nowMs);
      for (const s of slotSnaps) {
        if (!s.exists) {
          holdIntact = false;
          continue;
        }
        const slot = s.data() as GroundSlot;
        if (slot.status !== 'held' || slot.bookingId !== booking.id) holdIntact = false;
      }

      const paymentRef = this.db.collection('payments').doc(params.gatewayPaymentId);

      if (!holdIntact) {
        const flagged: Booking = {
          ...booking,
          status: 'refund_required',
          paymentStatus: 'refund_required',
          gatewayPaymentId: params.gatewayPaymentId,
          gatewayOrderId: params.gatewayOrderId,
          updatedAt: nowIST,
        };
        tx.set(bookingRef, flagged, { merge: true });
        tx.set(paymentRef, {
          gatewayPaymentId: params.gatewayPaymentId,
          bookingId: booking.id,
          uid: booking.uid,
          amountInPaise: params.amountInPaise,
          currency: 'INR',
          status: 'refund_required',
          method: params.method,
          verifiedAt: nowIST,
        });
        tx.set(this.db.collection('adminLogs').doc(), {
          type: 'refund_required',
          bookingId: booking.id,
          actorUid: booking.uid,
          message: `Hold expired before payment settlement for ${booking.groundName} (${booking.dateIST} ${booking.startTime}).`,
          createdAt: nowIST,
        });
        return flagged;
      }

      const checkinPin = booking.checkinPin || generateCheckinPin();
      const qrPayload =
        booking.qrPayload ||
        signQrPayload({
          bookingId: booking.id,
          groundId: booking.groundId,
          dateIST: booking.dateIST,
          uid: booking.uid,
        });

      const confirmed: Booking = {
        ...booking,
        status: 'confirmed',
        paymentStatus: params.paymentStatus,
        gatewayPaymentId: params.gatewayPaymentId,
        gatewayOrderId: params.gatewayOrderId,
        holdExpiresAt: null,
        checkinPin,
        qrPayload,
        updatedAt: nowIST,
      };

      slotRefs.forEach((slotRef) => {
        tx.update(slotRef, {
          status: 'booked',
          heldByUid: null,
          heldUntil: null,
          bookingId: booking.id,
        });
      });

      tx.set(bookingRef, confirmed, { merge: true });
      tx.set(paymentRef, {
        gatewayPaymentId: params.gatewayPaymentId,
        bookingId: booking.id,
        uid: booking.uid,
        amountInPaise: params.amountInPaise,
        currency: 'INR',
        status: params.paymentStatus === 'sandbox_paid' ? 'sandbox_paid' : 'captured',
        method: params.method,
        verifiedAt: nowIST,
      });

      if (confirmed.isOpenMatch) {
        tx.set(
          this.db.collection('openMatches').doc(booking.id),
          buildOpenMatchProjection(confirmed, Boolean(ground?.isFreeCommunity))
        );
      }

      return confirmed;
    });
  }

  async claimEmailSend(bookingId: string): Promise<boolean> {
    const ref = this.db.collection('bookings').doc(bookingId);
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return false;
      const b = snap.data() as Booking;
      if (b.emailSentAt !== null) return false;
      tx.update(ref, { emailSentAt: 'in_progress' });
      return true;
    });
  }

  async saveEmailResult(
    bookingId: string,
    emailStatus: EmailStatus,
    emailHtmlPreview: string
  ): Promise<Booking | null> {
    const ref = this.db.collection('bookings').doc(bookingId);
    const nowIST = getISTParts().timestampIST;
    await ref.update({
      emailStatus,
      emailSentAt: nowIST,
      emailHtmlPreview,
      updatedAt: nowIST,
    });
    const snap = await ref.get();
    return snap.exists ? (snap.data() as Booking) : null;
  }

  async getBookingById(bookingId: string): Promise<Booking | null> {
    const snap = await this.db.collection('bookings').doc(bookingId).get();
    return snap.exists ? (snap.data() as Booking) : null;
  }

  async listUserBookings(uid: string): Promise<Booking[]> {
    const snap = await this.db
      .collection('bookings')
      .where('uid', '==', uid)
      .orderBy('createdAt', 'desc')
      .limit(50)
      .get();
    return snap.docs.map((d) => d.data() as Booking);
  }

  async cancelBooking(
    authUser: AuthUserContext,
    bookingId: string
  ): Promise<CancelBookingResult> {
    return this.db.runTransaction(async (tx) => {
      const bookingRef = this.db.collection('bookings').doc(bookingId);
      const bookingSnap = await tx.get(bookingRef);
      if (!bookingSnap.exists) throw new HttpError(404, 'Booking not found', 'BOOKING_NOT_FOUND');
      const booking = bookingSnap.data() as Booking;
      if (booking.uid !== authUser.uid && !authUser.isAdmin) {
        throw new HttpError(403, 'Forbidden', 'FORBIDDEN');
      }
      const check = canCancelBooking(booking);
      if (!check.allowed) {
        throw new HttpError(400, check.reason || 'Cannot cancel booking', 'CANCEL_BLOCKED');
      }

      const groundRef = this.db.collection('grounds').doc(booking.groundId);
      const quotaRef = this.db.collection('userQuotas').doc(`${booking.uid}_${booking.dateIST}`);
      const slotRefs = booking.slotIds.map((id) => groundRef.collection('slots').doc(id));
      const wlRefs = booking.slotIds.map((id) =>
        this.db.collection('waitlists').doc(`${booking.groundId}_${id}`)
      );

      const [quotaSnap, ...restSnaps] = await tx.getAll(quotaRef, ...slotRefs, ...wlRefs);
      const slotSnaps = restSnaps.slice(0, slotRefs.length);
      const wlSnaps = restSnaps.slice(slotRefs.length);

      const nowIST = getISTParts().timestampIST;
      const updated: Booking = {
        ...booking,
        status: 'cancelled',
        holdExpiresAt: null,
        updatedAt: nowIST,
      };
      tx.set(bookingRef, updated, { merge: true });

      slotSnaps.forEach((sSnap, idx) => {
        if (sSnap.exists && (sSnap.data() as GroundSlot).bookingId === booking.id) {
          tx.update(slotRefs[idx], {
            status: 'available',
            heldByUid: null,
            heldUntil: null,
            bookingId: null,
            waitlistCount: 0,
          });
        }
      });

      const waitlistEmails = new Set<string>();
      wlSnaps.forEach((wSnap, idx) => {
        if (wSnap.exists) {
          const entries =
            (wSnap.data() as { subscribers?: Array<{ email: string }> }).subscribers || [];
          for (const e of entries) waitlistEmails.add(e.email);
          tx.delete(wlRefs[idx]);
        }
      });

      if (booking.status === 'confirmed' && booking.amountInRupees === 0 && quotaSnap.exists) {
        const prev = Number((quotaSnap.data() as { hoursUsed?: number }).hoursUsed || 0);
        tx.update(quotaRef, { hoursUsed: Math.max(0, prev - booking.hours), updatedAt: nowIST });
      }

      tx.delete(this.db.collection('openMatches').doc(booking.id));
      return { booking: updated, waitlistEmails: Array.from(waitlistEmails) };
    });
  }

  async joinWaitlist(
    authUser: AuthUserContext,
    groundId: string,
    slotId: string
  ): Promise<{ position: number }> {
    const slotRef = this.db.collection('grounds').doc(groundId).collection('slots').doc(slotId);
    const wlRef = this.db.collection('waitlists').doc(`${groundId}_${slotId}`);
    return this.db.runTransaction(async (tx) => {
      const [slotSnap, wlSnap] = await tx.getAll(slotRef, wlRef);
      if (!slotSnap.exists) throw new HttpError(404, 'Slot not found', 'SLOT_NOT_FOUND');
      const slot = slotSnap.data() as GroundSlot;
      if (slot.status === 'available') {
        throw new HttpError(400, 'Slot is available to book directly', 'SLOT_AVAILABLE');
      }
      const list = wlSnap.exists
        ? ((wlSnap.data() as { subscribers?: Array<{ uid: string; email: string }> }).subscribers || [])
        : [];
      const existing = list.findIndex((i) => i.uid === authUser.uid);
      if (existing >= 0) return { position: existing + 1 };
      list.push({ uid: authUser.uid, email: authUser.email });
      tx.set(wlRef, { groundId, slotId, subscribers: list }, { merge: true });
      tx.update(slotRef, { waitlistCount: list.length });
      return { position: list.length };
    });
  }

  async listOpenMatches(_viewerUid?: string, sport?: string): Promise<OpenMatchPublic[]> {
    const today = getTodayIST();
    let q = this.db
      .collection('openMatches')
      .where('status', '==', 'open')
      .where('dateIST', '>=', today)
      .orderBy('dateIST', 'asc');
    if (sport && sport !== 'All') {
      q = this.db
        .collection('openMatches')
        .where('status', '==', 'open')
        .where('sport', '==', sport)
        .where('dateIST', '>=', today)
        .orderBy('dateIST', 'asc');
    }
    const snap = await q.limit(50).get();
    return snap.docs.map((d) => d.data() as OpenMatchPublic);
  }

  async joinOpenMatch(authUser: AuthUserContext, bookingId: string): Promise<OpenMatchPublic> {
    const bookingRef = this.db.collection('bookings').doc(bookingId);
    const omRef = this.db.collection('openMatches').doc(bookingId);
    const user = await this.getOrCreateUser(authUser);

    return this.db.runTransaction(async (tx) => {
      const [bSnap, omSnap] = await tx.getAll(bookingRef, omRef);
      if (!bSnap.exists || !omSnap.exists) {
        throw new HttpError(404, 'Open match not found', 'OPEN_MATCH_NOT_FOUND');
      }
      const booking = bSnap.data() as Booking;
      const om = omSnap.data() as OpenMatchPublic;
      if (booking.joinedPlayers.some((p) => p.uid === authUser.uid)) {
        return { ...om, hasJoined: true };
      }
      if (booking.joinedPlayers.length >= booking.maxPlayers) {
        throw new HttpError(409, 'Open match is full', 'MATCH_FULL');
      }
      const nextPlayers = [
        ...booking.joinedPlayers,
        { uid: authUser.uid, displayName: getFirstName(user.fullName || 'Player') },
      ];
      const updatedProjection = buildOpenMatchProjection(
        { ...booking, joinedPlayers: nextPlayers },
        om.isFreeCommunity,
        authUser.uid
      );
      tx.update(bookingRef, {
        joinedPlayers: nextPlayers,
        updatedAt: getISTParts().timestampIST,
      });
      const { hasJoined: _ignore, ...persisted } = updatedProjection;
      tx.set(omRef, persisted, { merge: true });
      return updatedProjection;
    });
  }

  async createIssue(authUser: AuthUserContext, input: CreateIssueInput): Promise<GroundIssue> {
    const ground = await this.getGroundById(input.groundId);
    if (!ground) throw new HttpError(404, 'Ground not found', 'GROUND_NOT_FOUND');
    const user = await this.getOrCreateUser(authUser);
    const id = `ISS-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const issue: GroundIssue = {
      id,
      uid: authUser.uid,
      reporterName: user.fullName || authUser.email,
      groundId: ground.id,
      groundName: ground.name,
      category: input.category,
      description: input.description,
      status: 'open',
      createdAt: getISTParts().timestampIST,
    };
    await this.db.collection('groundIssues').doc(id).set(issue);
    return issue;
  }

  async getAdminOverview(): Promise<AdminOverviewResponse> {
    const [uSnap, bSnap, pSnap, iSnap, gSnap, lSnap, sSnap, eSnap] = await Promise.all([
      this.db.collection('users').limit(200).get(),
      this.db.collection('bookings').orderBy('createdAt', 'desc').limit(200).get(),
      this.db.collection('payments').limit(200).get(),
      this.db.collection('groundIssues').orderBy('createdAt', 'desc').limit(100).get(),
      this.db.collection('grounds').get(),
      this.db.collection('adminLogs').orderBy('createdAt', 'desc').limit(50).get(),
      this.db.collection('authSessions').limit(200).get(),
      this.db.collection('authEvents').orderBy('timestampIST', 'desc').limit(100).get(),
    ]);

    const customers = uSnap.docs.map((d) => sanitizeUserProfile(d.data() as StoredFirestoreUser));
    const bookings = bSnap.docs.map((d) => d.data() as Booking);
    const payments = pSnap.docs.map((d) => d.data() as PaymentRecord);
    const issues = iSnap.docs.map((d) => d.data() as GroundIssue);
    const grounds = gSnap.docs.map((d) => d.data() as Ground);
    const logs = lSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AdminLog, 'id'>) }));
    const rawSessions = sSnap.docs.map((d) => d.data() as UserAuthSession);
    const loginEvents = eSnap.docs.map((d) => d.data() as AuthActivityEvent);
    const sessionByUid = new Map(rawSessions.map((s) => [s.uid, s]));
    for (const u of customers) {
      const existingSession = sessionByUid.get(u.uid);
      if (existingSession) {
        sessionByUid.set(u.uid, {
          ...existingSession,
          isBanned: Boolean(u.isBanned),
          noShowCount: Number(u.noShowCount || 0),
        });
      } else {
        sessionByUid.set(u.uid, {
          uid: u.uid,
          fullName: u.fullName || u.email || 'Player',
          email: u.email || '',
          phone: u.phone || '',
          authProvider: u.authProvider || 'credentials',
          isAdmin: u.authProvider === 'admin',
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
    const userSessions = Array.from(sessionByUid.values()).sort((a, b) => {
      if (a.sessionStatus !== b.sessionStatus) {
        return a.sessionStatus === 'logged_in' ? -1 : 1;
      }
      return (a.lastSeenAt || '') < (b.lastSeenAt || '') ? 1 : -1;
    });
    const refundAlerts = bookings.filter((b) => b.status === 'refund_required');
    const { sdgMetrics, busyHourHeatmap } = computeSdgAndHeatmap(
      bookings,
      grounds,
      customers,
      new Map()
    );

    return {
      customers,
      userSessions,
      loginEvents,
      bookings,
      payments,
      refundAlerts,
      issues,
      grounds,
      busyHourHeatmap,
      sdgMetrics,
      logs,
      mode: SERVER_CONFIG.mode,
      timestampIST: getISTParts().timestampIST,
    };
  }

  async isUserBanned(uid: string): Promise<boolean> {
    const snap = await this.db.collection('users').doc(uid).get();
    if (!snap.exists) return false;
    return Boolean((snap.data() as StoredFirestoreUser).isBanned);
  }

  async setUserBanStatus(
    actor: AuthUserContext,
    targetUid: string,
    isBanned: boolean,
    reason?: string
  ): Promise<UserProfile> {
    if (targetUid === actor.uid) {
      throw new HttpError(400, 'Administrators cannot suspend their own account.', 'SELF_BAN_FORBIDDEN');
    }
    const userRef = this.db.collection('users').doc(targetUid);
    const snap = await userRef.get();
    if (!snap.exists) {
      throw new HttpError(404, 'Customer account not found.', 'USER_NOT_FOUND');
    }
    const existing = sanitizeUserProfile(snap.data() as StoredFirestoreUser);
    if (
      existing.role === 'admin' ||
      existing.authProvider === 'admin' ||
      (existing.email && ADMIN_EMAIL_SET.has(existing.email.toLowerCase()))
    ) {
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

    const batch = this.db.batch();
    batch.set(
      userRef,
      {
        isBanned: updated.isBanned,
        noShowCount: updated.noShowCount,
        tokenVersion: updated.tokenVersion,
        updatedAt: now,
      },
      { merge: true }
    );
    batch.set(
      this.db.collection('authSessions').doc(targetUid),
      isBanned
        ? { isBanned: true, sessionStatus: 'logged_out', lastLogoutAt: now, lastSeenAt: now }
        : { isBanned: false },
      { merge: true }
    );
    const label = updated.email || updated.phone || updated.uid;
    batch.set(this.db.collection('adminLogs').doc(), {
      type: 'user_ban',
      actorUid: actor.uid,
      message: `${isBanned ? 'Suspended' : 'Unsuspended'} account ${updated.fullName || label} (${label})${reason ? ` — ${reason}` : ''}`,
      createdAt: now,
    });
    await batch.commit();
    return updated;
  }

  async recordAdminLog(entry: Omit<AdminLog, 'id' | 'createdAt'>): Promise<AdminLog> {
    const now = getISTParts().timestampIST;
    const ref = this.db.collection('adminLogs').doc();
    const record: Omit<AdminLog, 'id'> = {
      ...entry,
      createdAt: now,
    };
    await ref.set(record);
    return { id: ref.id, ...record };
  }

  async createGround(actor: AuthUserContext, input: CreateGroundInput): Promise<Ground> {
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
      imageUrl: input.imageUrl || '/src/assets/images/ground_koramangala_cricket_1796404664825.jpg',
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
    await this.db.collection('grounds').doc(id).set(ground);
    const ops: Array<{ ref: FirebaseFirestore.DocumentReference; data: Record<string, unknown> }> = [];
    for (const dateIST of getRollingISTDates(7)) {
      for (const slot of buildDaySlots(id, dateIST, ground.isFreeCommunity)) {
        ops.push({
          ref: this.db.collection('grounds').doc(id).collection('slots').doc(slot.id),
          data: slot as unknown as Record<string, unknown>,
        });
      }
    }
    await this.commitChunked(ops);
    return ground;
  }

  async updateGround(
    _actor: AuthUserContext,
    groundId: string,
    input: UpdateGroundInput
  ): Promise<Ground> {
    const ref = this.db.collection('grounds').doc(groundId);
    const snap = await ref.get();
    if (!snap.exists) throw new HttpError(404, 'Ground not found', 'GROUND_NOT_FOUND');
    const existing = snap.data() as Ground;
    const updated: Ground = {
      ...existing,
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.area !== undefined ? { area: input.area } : {}),
      ...(input.address !== undefined ? { address: input.address } : {}),
      ...(input.city !== undefined ? { city: input.city } : {}),
      ...(input.distanceKm !== undefined ? { distanceKm: input.distanceKm } : {}),
      ...(input.sportTypes !== undefined ? { sportTypes: input.sportTypes } : {}),
      ...(input.pricePerHour !== undefined
        ? { pricePerHour: input.pricePerHour, isFreeCommunity: input.pricePerHour === 0 }
        : {}),
      ...(input.amenities !== undefined ? { amenities: input.amenities } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      nameMap: {
        en: input.name ?? existing.nameMap.en,
        kn: input.nameKn?.trim() || existing.nameMap.kn,
        hi: input.nameHi?.trim() || existing.nameMap.hi,
      },
    };
    await ref.set(updated, { merge: true });
    return updated;
  }

  async toggleSlotMaintenance(
    _actor: AuthUserContext,
    groundId: string,
    slotId: string,
    maintenance: boolean
  ): Promise<GroundSlot> {
    const ref = this.db.collection('grounds').doc(groundId).collection('slots').doc(slotId);
    const snap = await ref.get();
    if (!snap.exists) throw new HttpError(404, 'Slot not found', 'SLOT_NOT_FOUND');
    const slot = snap.data() as GroundSlot;
    if (maintenance && slot.status === 'booked') {
      throw new HttpError(409, 'Slot is already booked', 'SLOT_BOOKED');
    }
    const updated: GroundSlot = {
      ...slot,
      status: maintenance ? 'maintenance' : 'available',
      heldByUid: null,
      heldUntil: null,
      bookingId: null,
    };
    await ref.set(updated, { merge: true });
    return updated;
  }

  async verifyAdminCheckin(
    actor: AuthUserContext,
    input: { qrPayload?: string; bookingId?: string; checkinPin?: string }
  ): Promise<Booking> {
    let targetId = input.bookingId?.trim();
    if (input.qrPayload) {
      const verified = verifyQrPayload(input.qrPayload);
      if (!verified.valid || !verified.bookingId) {
        throw new HttpError(400, 'Invalid or tampered QR ticket signature', 'INVALID_QR');
      }
      targetId = verified.bookingId;
    }
    if (!targetId) throw new HttpError(400, 'Booking ID or QR payload required', 'INVALID_INPUT');

    const ref = this.db.collection('bookings').doc(targetId);
    const updated = await this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new HttpError(404, 'Booking not found', 'BOOKING_NOT_FOUND');
      const booking = snap.data() as Booking;
      if (!input.qrPayload && booking.checkinPin !== input.checkinPin) {
        throw new HttpError(400, 'Incorrect 4-digit gate PIN', 'INVALID_PIN');
      }
      if (booking.status === 'checked_in') {
        throw new HttpError(
          409,
          `Booking ${booking.id} was already checked in at ${booking.checkedInAt || 'an earlier time'}. Duplicate check-in rejected.`,
          'ALREADY_CHECKED_IN'
        );
      }
      if (booking.status !== 'confirmed') {
        throw new HttpError(400, `Cannot check in a ${booking.status} booking`, 'INVALID_STATUS');
      }
      const nowIST = getISTParts().timestampIST;
      const nextBooking: Booking = {
        ...booking,
        status: 'checked_in',
        checkedInAt: nowIST,
        updatedAt: nowIST,
      };
      tx.set(ref, nextBooking, { merge: true });
      tx.set(this.db.collection('adminLogs').doc(), {
        type: 'checkin',
        bookingId: booking.id,
        actorUid: actor.uid,
        message: `Checked in ${booking.userName} at ${booking.groundName}`,
        createdAt: nowIST,
      });
      return nextBooking;
    });
    return updated;
  }

  private async recordFirestoreAuthEvent(
    user: UserProfile,
    isAdmin: boolean,
    action: AuthActivityAction
  ): Promise<void> {
    const now = getISTParts().timestampIST;
    const ref = this.db.collection('authSessions').doc(user.uid);
    const snap = await ref.get();
    const prev = snap.exists ? (snap.data() as UserAuthSession) : null;
    const isLogout = action === 'logout';
    const provider = user.authProvider || (isAdmin ? 'admin' : 'credentials');
    const session: UserAuthSession = {
      uid: user.uid,
      fullName: user.fullName || user.email || 'Player',
      email: user.email || '',
      phone: user.phone || '',
      authProvider: provider,
      isAdmin: isAdmin || Boolean(prev?.isAdmin),
      sessionStatus: isLogout ? 'logged_out' : 'logged_in',
      lastLoginAt: isLogout ? prev?.lastLoginAt || now : now,
      lastLogoutAt: isLogout ? now : prev?.lastLogoutAt || null,
      lastSeenAt: now,
      loginCount: isLogout ? prev?.loginCount || 1 : (prev?.loginCount || 0) + 1,
    };
    const eventId = `AUTH-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const event: AuthActivityEvent = {
      id: eventId,
      uid: user.uid,
      fullName: session.fullName,
      email: session.email,
      phone: session.phone,
      authProvider: provider,
      action,
      timestampIST: now,
    };
    await Promise.all([
      ref.set(session, { merge: true }),
      this.db.collection('authEvents').doc(eventId).set(event),
    ]);
  }

  async registerWithCredentials(input: RegisterInput): Promise<CredentialAuthResult> {
    const now = getISTParts().timestampIST;
    const uid = `usr-${crypto.randomBytes(6).toString('hex')}`;
    const email = (input.email || '').trim().toLowerCase();
    const phone = normalizeIndianPhone(input.phone || '');

    const isAdmin = Boolean(email && ADMIN_EMAIL_SET.has(email));
    const passwordHash = hashPassword(input.password);
    const user: UserProfile = {
      uid,
      email,
      emailVerified: true,
      fullName: input.fullName.trim(),
      phone,
      preferredLang: 'en',
      isProfileComplete: true,
      role: isAdmin ? 'admin' : 'player',
      authProvider: 'credentials',
      createdAt: now,
      updatedAt: now,
    };

    // Enforce unique email and unique 10-digit phone atomically inside a Firestore transaction
    await this.db.runTransaction(async (tx) => {
      const lockRefs: FirebaseFirestore.DocumentReference[] = [];
      const emailLockRef = email
        ? this.db.collection('uniqueIdentifiers').doc(makeEmailLockId(email))
        : null;
      const phoneLockRef = phone
        ? this.db.collection('uniqueIdentifiers').doc(makePhoneLockId(phone))
        : null;

      if (emailLockRef) lockRefs.push(emailLockRef);
      if (phoneLockRef) lockRefs.push(phoneLockRef);

      const lockSnaps = lockRefs.length > 0 ? await tx.getAll(...lockRefs) : [];
      let idx = 0;
      if (emailLockRef) {
        if (lockSnaps[idx++]?.exists) {
          throw new HttpError(
            409,
            'An account with this email already exists. Please sign in.',
            'EMAIL_EXISTS'
          );
        }
      }
      if (phoneLockRef) {
        if (lockSnaps[idx++]?.exists) {
          throw new HttpError(
            409,
            'An account with this phone number already exists. Please sign in.',
            'PHONE_EXISTS'
          );
        }
      }

      if (emailLockRef) {
        tx.create(emailLockRef, { type: 'email', value: email, uid, createdAt: now });
      }
      if (phoneLockRef) {
        tx.create(phoneLockRef, { type: 'phone', value: phone, uid, createdAt: now });
      }

      // Store user profile + salted scrypt passwordHash persistently in Firestore `users` collection
      const storedUser: StoredFirestoreUser = { ...user, passwordHash };
      tx.create(this.db.collection('users').doc(uid), storedUser);
      tx.create(this.db.collection('accounts').doc(uid), {
        uid,
        email,
        phone,
        passwordHash,
        isAdmin,
        createdAt: now,
      });
    });

    await this.recordFirestoreAuthEvent(user, isAdmin, 'register');
    return { user, isAdmin };
  }

  private async findStoredUserByIdentifier(identifier: string): Promise<{
    user: StoredFirestoreUser;
    passwordHash: string;
    isAdmin: boolean;
  } | null> {
    const trimmed = identifier.trim();
    const isEmail = trimmed.includes('@');
    const normalizedEmail = isEmail ? trimmed.toLowerCase() : '';
    const normalizedPhone = !isEmail ? normalizeIndianPhone(trimmed) : '';

    // 1. O(1) lookup via uniqueIdentifiers lock doc
    const lockId = isEmail
      ? makeEmailLockId(normalizedEmail)
      : normalizedPhone
        ? makePhoneLockId(normalizedPhone)
        : null;
    if (lockId) {
      const lockSnap = await this.db.collection('uniqueIdentifiers').doc(lockId).get();
      if (lockSnap.exists) {
        const uid = String((lockSnap.data() as { uid?: string }).uid || '');
        if (uid) {
          const [uSnap, aSnap] = await Promise.all([
            this.db.collection('users').doc(uid).get(),
            this.db.collection('accounts').doc(uid).get(),
          ]);
          if (uSnap.exists) {
            const u = uSnap.data() as StoredFirestoreUser;
            const acc = aSnap.exists
              ? (aSnap.data() as { passwordHash?: string; isAdmin?: boolean })
              : null;
            const passwordHash = u.passwordHash || acc?.passwordHash || '';
            if (passwordHash) {
              const isAdmin =
                u.role === 'admin' ||
                Boolean(acc?.isAdmin) ||
                Boolean(u.email && ADMIN_EMAIL_SET.has(u.email.toLowerCase()));
              return { user: u, passwordHash, isAdmin };
            }
          }
        }
      }
    }

    // 2. Fallback query on `users` collection
    const userSnap = isEmail
      ? await this.db.collection('users').where('email', '==', normalizedEmail).limit(1).get()
      : normalizedPhone
        ? await this.db.collection('users').where('phone', '==', normalizedPhone).limit(1).get()
        : null;
    if (userSnap && !userSnap.empty) {
      const u = userSnap.docs[0].data() as StoredFirestoreUser;
      let passwordHash = u.passwordHash || '';
      let accAdmin = false;
      if (!passwordHash) {
        const aSnap = await this.db.collection('accounts').doc(u.uid).get();
        if (aSnap.exists) {
          const acc = aSnap.data() as { passwordHash?: string; isAdmin?: boolean };
          passwordHash = acc.passwordHash || '';
          accAdmin = Boolean(acc.isAdmin);
        }
      }
      if (passwordHash) {
        const isAdmin =
          u.role === 'admin' ||
          accAdmin ||
          Boolean(u.email && ADMIN_EMAIL_SET.has(u.email.toLowerCase()));
        return { user: u, passwordHash, isAdmin };
      }
    }

    // 3. Fallback query on legacy `accounts` collection
    const accSnap = isEmail
      ? await this.db.collection('accounts').where('email', '==', normalizedEmail).limit(1).get()
      : normalizedPhone
        ? await this.db.collection('accounts').where('phone', '==', normalizedPhone).limit(1).get()
        : null;
    if (accSnap && !accSnap.empty) {
      const acc = accSnap.docs[0].data() as {
        uid: string;
        email?: string;
        phone?: string;
        passwordHash: string;
        isAdmin?: boolean;
      };
      const uSnap = await this.db.collection('users').doc(acc.uid).get();
      if (uSnap.exists && acc.passwordHash) {
        const u = uSnap.data() as StoredFirestoreUser;
        const isAdmin =
          u.role === 'admin' ||
          Boolean(acc.isAdmin) ||
          Boolean(u.email && ADMIN_EMAIL_SET.has(u.email.toLowerCase()));
        return { user: u, passwordHash: acc.passwordHash, isAdmin };
      }
    }

    return null;
  }

  async loginWithCredentials(identifier: string, password: string): Promise<CredentialAuthResult> {
    const found = await this.findStoredUserByIdentifier(identifier);
    if (!found || !verifyPassword(password, found.passwordHash)) {
      throw new HttpError(401, 'Invalid email/phone or password.', 'INVALID_CREDENTIALS');
    }
    const safeUser = sanitizeUserProfile(found.user);
    if (safeUser.isBanned) {
      throw new HttpError(403, 'Account suspended', 'ACCOUNT_SUSPENDED');
    }
    await this.recordFirestoreAuthEvent(safeUser, found.isAdmin, 'login');
    return { user: safeUser, isAdmin: found.isAdmin };
  }

  async loginAdminWithCredentials(email: string, password: string): Promise<CredentialAuthResult> {
    const normalized = email.trim().toLowerCase();
    const isConfiguredAdminEmail =
      ADMIN_EMAIL_SET.has(normalized) || normalized === SERVER_CONFIG.defaultAdminEmail;

    // 1. Verify against ADMIN_EMAILS + ADMIN_PASSWORD configured in environment
    if (
      isConfiguredAdminEmail &&
      SERVER_CONFIG.defaultAdminPassword &&
      timingSafeStringMatch(password, SERVER_CONFIG.defaultAdminPassword)
    ) {
      const now = getISTParts().timestampIST;
      const adminUid =
        normalized === SERVER_CONFIG.defaultAdminEmail
          ? 'admin-primary-1'
          : `admin-${crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 12)}`;
      const ref = this.db.collection('users').doc(adminUid);
      const snap = await ref.get();
      const existing = snap.exists ? sanitizeUserProfile(snap.data() as StoredFirestoreUser) : null;
      if (existing?.isBanned) {
        throw new HttpError(403, 'Account suspended', 'ACCOUNT_SUSPENDED');
      }
      const user: UserProfile = {
        uid: adminUid,
        email: normalized,
        emailVerified: true,
        fullName: existing?.fullName || 'Bookie Admin',
        phone: existing?.phone || '',
        preferredLang: existing?.preferredLang || 'en',
        isProfileComplete: true,
        role: 'admin',
        authProvider: 'admin',
        isBanned: false,
        noShowCount: existing?.noShowCount || 0,
        createdAt: existing?.createdAt || now,
        updatedAt: now,
      };
      await ref.set(user, { merge: true });
      await this.recordFirestoreAuthEvent(user, true, 'admin_login');
      return { user, isAdmin: true };
    }

    // 2. Verify against Firestore user account with `role: 'admin'` or ADMIN_EMAILS membership
    const found = await this.findStoredUserByIdentifier(normalized);
    if (found && found.isAdmin && verifyPassword(password, found.passwordHash)) {
      const safeUser = sanitizeUserProfile(found.user);
      if (safeUser.isBanned) {
        throw new HttpError(403, 'Account suspended', 'ACCOUNT_SUSPENDED');
      }
      await this.recordFirestoreAuthEvent(safeUser, true, 'admin_login');
      return { user: safeUser, isAdmin: true };
    }

    throw new HttpError(401, 'Invalid admin email or password.', 'INVALID_ADMIN_CREDENTIALS');
  }

  async syncGoogleUser(input: GoogleAuthSyncInput): Promise<CredentialAuthResult> {
    const now = getISTParts().timestampIST;
    const normalizedEmail = input.email.trim().toLowerCase();
    const isAdmin = ADMIN_EMAIL_SET.has(normalizedEmail);
    const ref = this.db.collection('users').doc(input.uid);
    const snap = await ref.get();
    const existing = snap.exists ? sanitizeUserProfile(snap.data() as StoredFirestoreUser) : null;
    if (existing?.isBanned) {
      throw new HttpError(403, 'Account suspended', 'ACCOUNT_SUSPENDED');
    }
    const user: UserProfile = existing
      ? {
          ...existing,
          email: normalizedEmail,
          role: existing.role || (isAdmin ? 'admin' : 'player'),
          updatedAt: now,
        }
      : {
          uid: input.uid,
          email: normalizedEmail,
          emailVerified: true,
          fullName: input.fullName.trim() || normalizedEmail.split('@')[0],
          phone: '',
          preferredLang: 'en',
          isProfileComplete: true,
          role: isAdmin ? 'admin' : 'player',
          authProvider: 'google',
          isBanned: false,
          noShowCount: 0,
          createdAt: now,
          updatedAt: now,
        };
    await ref.set(user, { merge: true });
    await this.recordFirestoreAuthEvent(user, isAdmin || user.role === 'admin', 'login');
    return { user, isAdmin: isAdmin || user.role === 'admin' };
  }

  async findAccountByRecoveryChannel(
    channel: 'phone' | 'email',
    identifier: string
  ): Promise<{ uid: string; email: string; phone: string; fullName: string } | null> {
    if (channel === 'phone') {
      const digits = normalizeIndianPhone(identifier);
      if (!digits) return null;

      const lockSnap = await this.db.collection('uniqueIdentifiers').doc(makePhoneLockId(digits)).get();
      if (lockSnap.exists) {
        const uid = String((lockSnap.data() as { uid?: string }).uid || '');
        if (uid) {
          const userSnap = await this.db.collection('users').doc(uid).get();
          if (userSnap.exists) {
            const user = sanitizeUserProfile(userSnap.data() as StoredFirestoreUser);
            return {
              uid: user.uid,
              email: user.email || '',
              phone: user.phone || digits,
              fullName: user.fullName || `Player ${digits.slice(-4)}`,
            };
          }
        }
      }

      const userSnap = await this.db.collection('users').where('phone', '==', digits).limit(1).get();
      if (!userSnap.empty) {
        const user = sanitizeUserProfile(userSnap.docs[0].data() as StoredFirestoreUser);
        return {
          uid: user.uid,
          email: user.email || '',
          phone: user.phone || digits,
          fullName: user.fullName || `Player ${digits.slice(-4)}`,
        };
      }

      const accSnap = await this.db.collection('accounts').where('phone', '==', digits).limit(1).get();
      if (!accSnap.empty) {
        const acc = accSnap.docs[0].data() as { uid: string; email?: string; phone?: string };
        const uSnap = await this.db.collection('users').doc(acc.uid).get();
        const user = uSnap.exists ? sanitizeUserProfile(uSnap.data() as StoredFirestoreUser) : null;
        return {
          uid: acc.uid,
          email: user?.email || acc.email || '',
          phone: user?.phone || acc.phone || digits,
          fullName: user?.fullName || `Player ${digits.slice(-4)}`,
        };
      }
      return null;
    }

    const normalizedEmail = identifier.trim().toLowerCase();
    if (!normalizedEmail) return null;

    const lockSnap = await this.db
      .collection('uniqueIdentifiers')
      .doc(makeEmailLockId(normalizedEmail))
      .get();
    if (lockSnap.exists) {
      const uid = String((lockSnap.data() as { uid?: string }).uid || '');
      if (uid) {
        const userSnap = await this.db.collection('users').doc(uid).get();
        if (userSnap.exists) {
          const user = sanitizeUserProfile(userSnap.data() as StoredFirestoreUser);
          return {
            uid: user.uid,
            email: user.email || normalizedEmail,
            phone: user.phone || '',
            fullName: user.fullName || normalizedEmail.split('@')[0] || 'Player',
          };
        }
      }
    }

    const userSnap = await this.db
      .collection('users')
      .where('email', '==', normalizedEmail)
      .limit(1)
      .get();
    if (!userSnap.empty) {
      const user = sanitizeUserProfile(userSnap.docs[0].data() as StoredFirestoreUser);
      return {
        uid: user.uid,
        email: user.email || normalizedEmail,
        phone: user.phone || '',
        fullName: user.fullName || normalizedEmail.split('@')[0] || 'Player',
      };
    }

    const accSnap = await this.db
      .collection('accounts')
      .where('email', '==', normalizedEmail)
      .limit(1)
      .get();
    if (!accSnap.empty) {
      const acc = accSnap.docs[0].data() as { uid: string; email?: string; phone?: string };
      const uSnap = await this.db.collection('users').doc(acc.uid).get();
      const user = uSnap.exists ? sanitizeUserProfile(uSnap.data() as StoredFirestoreUser) : null;
      return {
        uid: acc.uid,
        email: user?.email || acc.email || normalizedEmail,
        phone: user?.phone || acc.phone || '',
        fullName: user?.fullName || normalizedEmail.split('@')[0] || 'Player',
      };
    }
    return null;
  }

  async resetAccountPassword(uid: string, newPassword: string): Promise<UserProfile> {
    const now = getISTParts().timestampIST;
    const accRef = this.db.collection('accounts').doc(uid);
    const userRef = this.db.collection('users').doc(uid);
    const [accSnap, userSnap] = await Promise.all([accRef.get(), userRef.get()]);
    if (!accSnap.exists && !userSnap.exists) {
      throw new HttpError(404, 'Account not found for password reset.', 'ACCOUNT_NOT_FOUND');
    }

    const user: UserProfile = userSnap.exists
      ? sanitizeUserProfile(userSnap.data() as StoredFirestoreUser)
      : {
          uid,
          email: (accSnap.data()?.email as string) || '',
          emailVerified: true,
          fullName: 'Player',
          phone: (accSnap.data()?.phone as string) || '',
          preferredLang: 'en' as SupportedLang,
          isProfileComplete: true,
          role: 'player',
          authProvider: 'credentials' as const,
          createdAt: now,
          updatedAt: now,
        };

    const passwordHash = hashPassword(newPassword);
    const isAdmin =
      user.role === 'admin' || Boolean(user.email && ADMIN_EMAIL_SET.has(user.email.toLowerCase()));
    await Promise.all([
      accRef.set(
        {
          uid,
          email: user.email || '',
          phone: user.phone || '',
          passwordHash,
          isAdmin,
          updatedAt: now,
        },
        { merge: true }
      ),
      userRef.set({ ...user, passwordHash, updatedAt: now }, { merge: true }),
    ]);

    return { ...user, updatedAt: now };
  }

  async recordUserLogout(authUser: AuthUserContext): Promise<void> {
    const now = getISTParts().timestampIST;
    const uSnap = await this.db.collection('users').doc(authUser.uid).get();
    const user: UserProfile = uSnap.exists
      ? sanitizeUserProfile(uSnap.data() as StoredFirestoreUser)
      : {
          uid: authUser.uid,
          email: authUser.email,
          emailVerified: authUser.emailVerified,
          fullName: authUser.displayName || authUser.email || 'Player',
          phone: authUser.phone || '',
          preferredLang: 'en',
          isProfileComplete: true,
          authProvider: authUser.isAdmin ? 'admin' : 'credentials',
          createdAt: now,
          updatedAt: now,
        };
    await this.recordFirestoreAuthEvent(user, authUser.isAdmin, 'logout');
  }

  async touchUserPresence(authUser: AuthUserContext): Promise<void> {
    const now = getISTParts().timestampIST;
    await this.db
      .collection('authSessions')
      .doc(authUser.uid)
      .set({ lastSeenAt: now }, { merge: true });
  }

  async upsertExternalGround(input: SelectPlaceGroundInput): Promise<Ground> {
    const id = `gplace-${input.placeId}`;
    const ref = this.db.collection('grounds').doc(id);
    const snap = await ref.get();
    const now = getISTParts().timestampIST;
    const ground: Ground = snap.exists
      ? (snap.data() as Ground)
      : {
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
    if (!snap.exists) {
      await ref.set(ground, { merge: true });
    }
    // Idempotent rolling 7-day slot creation without overwriting existing bookings
    for (const dateIST of getRollingISTDates(7)) {
      await this.createSlotsIfMissing(id, dateIST, ground.isFreeCommunity);
    }
    return ground;
  }

  async markBookingEmailSent(bookingId: string, uid: string): Promise<Booking | null> {
    const ref = this.db.collection('bookings').doc(bookingId);
    const snap = await ref.get();
    if (!snap.exists) return null;
    const booking = snap.data() as Booking;
    if (booking.uid !== uid) return null;
    const now = getISTParts().timestampIST;
    const updated: Booking = { ...booking, emailStatus: 'sent', emailSentAt: now, updatedAt: now };
    await ref.set(updated, { merge: true });
    return updated;
  }
}
