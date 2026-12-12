import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canCancelBooking,
  computeBookingPricing,
  ForgotPasswordRequestSchema,
  getRollingISTDates,
  getSlotStartEpochMs,
  haversineDistanceKm,
  INDIAN_LANGUAGES,
  isSlotInPastIST,
  localizeGroundName,
  normalizeIndianPhone,
  RegisterSchema,
  ResetPasswordSchema,
  UpdateProfileSchema,
  VerifyResetOtpSchema,
} from './contracts';
import { LruTtlCache } from '../server/utils/cache';
import {
  computeHmacSha256Hex,
  csvEscape,
  escapeHtml,
  safeCompareHex,
  signQrPayload,
  verifyQrPayload,
} from '../server/utils/security';
import {
  createSessionToken,
  hashPassword,
  verifyPassword,
  verifySessionToken,
} from '../server/utils/session';
import { DemoMemoryRepository } from '../server/data/demoRepository';
import {
  MAX_OTP_ATTEMPTS,
  OTP_TTL_MS,
  PasswordResetManager,
} from '../server/services/passwordResetService';
import { sendBookingConfirmationEmail } from '../server/services/emailService';
import { buildWebOtpSmsBody } from '../server/services/smsService';
import { isCorsOriginAllowed, parseAllowedOrigins } from '../server/config';
import {
  ADMIN_LOCKOUT_DURATION_MS,
  ADMIN_LOCKOUT_MAX_ATTEMPTS,
  AdminLockoutManager,
} from '../server/services/adminLockoutService';
import { verifyTurnstileToken } from '../server/services/turnstileService';

test('computeBookingPricing computes exact rupees, paise, and per-player split', () => {
  assert.deepEqual(computeBookingPricing(800, 2, 8), {
    amountInRupees: 1600,
    amountInPaise: 160000,
    costPerPlayer: 200,
  });
  assert.deepEqual(computeBookingPricing(0, 2, 10), {
    amountInRupees: 0,
    amountInPaise: 0,
    costPerPlayer: 0,
  });
});

test('canCancelBooking blocks checked-in bookings and bookings <30 mins before IST start', () => {
  const slotStart = getSlotStartEpochMs('2026-12-10', '18:00');
  assert.equal(
    canCancelBooking(
      { status: 'confirmed', dateIST: '2026-12-10', startTime: '18:00' },
      slotStart - 45 * 60_000
    ).allowed,
    true
  );
  assert.equal(
    canCancelBooking(
      { status: 'confirmed', dateIST: '2026-12-10', startTime: '18:00' },
      slotStart - 20 * 60_000
    ).allowed,
    false
  );
  assert.equal(
    canCancelBooking(
      { status: 'checked_in', dateIST: '2026-12-10', startTime: '18:00' },
      slotStart - 120 * 60_000
    ).allowed,
    false
  );
});

test('isSlotInPastIST evaluates Asia/Kolkata offset accurately', () => {
  const startMs = getSlotStartEpochMs('2026-12-10', '06:00');
  assert.equal(isSlotInPastIST('2026-12-10', '06:00', startMs - 1000), false);
  assert.equal(isSlotInPastIST('2026-12-10', '06:00', startMs + 1000), true);
});

test('UpdateProfileSchema and RegisterSchema validate Indian phone, email, and 13 languages', () => {
  assert.equal(INDIAN_LANGUAGES.length, 13);
  assert.equal(
    UpdateProfileSchema.safeParse({
      fullName: 'Aarav Sharma',
      phone: '9845012345',
      preferredLang: 'ta',
    }).success,
    true
  );
  assert.equal(
    UpdateProfileSchema.safeParse({
      fullName: 'Aarav Sharma',
      phone: '1234567890',
      preferredLang: 'en',
    }).success,
    false
  );
  assert.equal(
    RegisterSchema.safeParse({
      fullName: 'Priya Nair',
      phone: '+91 98765-43210',
      email: 'priya@example.com',
      password: 'Password@123',
      preferredLang: 'ml',
    }).success,
    true
  );
  assert.equal(normalizeIndianPhone('+91 98765 43210'), '9876543210');
  assert.equal(normalizeIndianPhone('09845012345'), '9845012345');
});

test('haversineDistanceKm computes realistic great-circle distance', () => {
  const km = haversineDistanceKm(12.9716, 77.5946, 12.9352, 77.6245);
  assert.ok(km > 4 && km < 6.5, `Expected ~5.2 km, got ${km}`);
});

test('hashPassword/verifyPassword and session token HMAC signing work securely', () => {
  const hashed = hashPassword('MySecurePass@2026');
  assert.equal(verifyPassword('MySecurePass@2026', hashed), true);
  assert.equal(verifyPassword('WrongPass', hashed), false);

  const secret = 'test-session-secret-key';
  const token = createSessionToken(
    { uid: 'usr-1', email: 'player@bookie.in', displayName: 'Player One', isAdmin: false },
    secret
  );
  const decoded = verifySessionToken(token, secret);
  assert.ok(decoded);
  assert.equal(decoded?.uid, 'usr-1');
  assert.equal(decoded?.isAdmin, false);
  assert.equal(verifySessionToken(`${token}tampered`, secret), null);
});

test('localizeGroundName falls back cleanly to English', () => {
  const ground = {
    name: 'Test Ground',
    nameMap: { en: 'Test Ground', kn: 'ಟೆಸ್ಟ್ ಮೈದಾನ', hi: '' },
  };
  assert.equal(localizeGroundName(ground, 'kn'), 'ಟೆಸ್ಟ್ ಮೈದಾನ');
  assert.equal(localizeGroundName(ground, 'hi'), 'Test Ground');
  assert.equal(localizeGroundName(ground, 'ta'), 'Test Ground');
});

test('LruTtlCache enforces TTL expiration and max size LRU eviction', () => {
  const cache = new LruTtlCache(10);
  cache.set('k1', 'v1', 1000, 100);
  assert.equal(cache.get('k1', 500), 'v1');
  assert.equal(cache.get('k1', 1200), undefined);

  for (let i = 0; i < 12; i++) {
    cache.set(`item-${i}`, i, 10_000, 2000);
  }
  assert.equal(cache.getStats().size, 10);
  assert.equal(cache.get('item-0', 2100), undefined);
  assert.equal(cache.get('item-11', 2100), 11);
});

test('safeCompareHex and QR HMAC signing reject tampered tokens', () => {
  const secret = 'test-secret-key-for-unit-test';
  const digest = computeHmacSha256Hex('order_1|pay_1', secret);
  assert.equal(safeCompareHex(digest, digest), true);
  assert.equal(safeCompareHex(digest, digest.slice(0, -2)), false);
  assert.equal(safeCompareHex(digest, 'zzzz'), false);

  const token = signQrPayload(
    { bookingId: 'BK-1234', groundId: 'ground-1', dateIST: '2026-12-10', uid: 'u1' },
    secret
  );
  const verified = verifyQrPayload(token, secret);
  assert.equal(verified.valid, true);
  assert.equal(verified.bookingId, 'BK-1234');
  assert.equal(verifyQrPayload(`${token.slice(0, -2)}00`, secret).valid, false);
  assert.equal(escapeHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
  assert.equal(csvEscape('=SUM(1,1)'), `"'=SUM(1,1)"`);
  assert.ok(csvEscape('\t=1+1').startsWith("'"));
  assert.ok(csvEscape(' =HYPERLINK("http://example.com")').replace(/^"/, '').startsWith("'"));
});

test('DemoMemoryRepository credentials auth, admin login, cash booking, atomic mutex, and 2h free quota', async () => {
  const repo = new DemoMemoryRepository({ inMemoryOnly: true });
  await repo.ensureSeedDataAndRollingSlots();

  // Register user with phone + email + password and sign in using phone OR email
  const created = await repo.registerWithCredentials({
    fullName: 'Rohan Verma',
    phone: '9880123456',
    email: 'rohan@example.com',
    password: 'StrongPassword1',
  });
  assert.equal(created.user.phone, '9880123456');

  const byPhone = await repo.loginWithCredentials('9880123456', 'StrongPassword1');
  assert.equal(byPhone.user.uid, created.user.uid);

  const byEmail = await repo.loginWithCredentials('rohan@example.com', 'StrongPassword1');
  assert.equal(byEmail.user.uid, created.user.uid);

  // Admin credential verification + real-time login/logout tracking
  const admin = await repo.loginAdminWithCredentials('sanxsandesh@gmail.com', 'SanSandesh123');
  assert.equal(admin.isAdmin, true);
  assert.equal(admin.user.email, 'sanxsandesh@gmail.com');
  await assert.rejects(
    () => repo.loginAdminWithCredentials('sanxsandesh@gmail.com', 'WrongPass123'),
    (err: unknown) => (err as { status?: number }).status === 401
  );

  let adminOverview = await repo.getAdminOverview();
  const rohanOnline = adminOverview.userSessions.find((s) => s.uid === created.user.uid);
  assert.equal(rohanOnline?.sessionStatus, 'logged_in');
  assert.ok((rohanOnline?.loginCount || 0) >= 3);

  await repo.recordUserLogout({
    uid: created.user.uid,
    email: created.user.email,
    phone: created.user.phone,
    emailVerified: true,
    displayName: created.user.fullName,
    isAdmin: false,
  });
  adminOverview = await repo.getAdminOverview();
  const rohanOffline = adminOverview.userSessions.find((s) => s.uid === created.user.uid);
  assert.equal(rohanOffline?.sessionStatus, 'logged_out');
  assert.ok(rohanOffline?.lastLogoutAt);
  assert.equal(adminOverview.loginEvents[0]?.action, 'logout');
  assert.equal(adminOverview.loginEvents[0]?.uid, created.user.uid);

  const dates = getRollingISTDates(7);
  const futureDate = dates[dates.length - 1];
  const slotId = `${futureDate}_1800`;
  const dummyOrderFactory = async (amount: number) => ({
    id: 'cash_unused',
    amount,
    currency: 'INR',
    keyId: null,
    sandbox: true,
  });

  let winningBookingStatus = '';
  let winningPaymentStatus = '';
  const outcomes = await Promise.all(
    Array.from({ length: 25 }, async (_, idx) => {
      try {
        const res = await repo.holdBooking(
          {
            uid: `u-${idx}`,
            email: `u${idx}@bookie.local`,
            emailVerified: true,
            displayName: `Player ${idx}`,
            isAdmin: false,
          },
          {
            groundId: 'ground-indiranagar',
            dateIST: futureDate,
            slotIds: [slotId],
            sport: 'Football',
            isOpenMatch: false,
            maxPlayers: 6,
            paymentMode: 'cash',
          },
          dummyOrderFactory
        );
        winningBookingStatus = res.booking.status;
        winningPaymentStatus = res.booking.paymentStatus;
        return 201;
      } catch (e) {
        return (e as { status?: number }).status || 500;
      }
    })
  );

  assert.equal(outcomes.filter((s) => s === 201).length, 1);
  assert.equal(outcomes.filter((s) => s === 409).length, 24);
  assert.equal(winningBookingStatus, 'confirmed');
  assert.equal(winningPaymentStatus, 'cash_on_arrival');

  // Fair-play 2h free ground daily quota enforcement
  const freeUser = {
    uid: 'quota-user-1',
    email: 'quota@bookie.local',
    emailVerified: true,
    displayName: 'Quota Tester',
    isAdmin: false,
  };
  const freeBooking = await repo.holdBooking(
    freeUser,
    {
      groundId: 'ground-koramangala',
      dateIST: futureDate,
      slotIds: [`${futureDate}_0800`, `${futureDate}_0900`],
      sport: 'Cricket',
      isOpenMatch: false,
      maxPlayers: 6,
      paymentMode: 'cash',
    },
    dummyOrderFactory
  );

  await assert.rejects(
    () =>
      repo.holdBooking(
        freeUser,
        {
          groundId: 'ground-koramangala',
          dateIST: futureDate,
          slotIds: [`${futureDate}_1000`],
          sport: 'Cricket',
          isOpenMatch: false,
          maxPlayers: 6,
          paymentMode: 'cash',
        },
        dummyOrderFactory
      ),
    (err: unknown) => (err as { status?: number }).status === 409
  );

  // Admin check-in succeeds once and rejects duplicate replay with 409
  const adminActor = {
    uid: 'admin-primary-1',
    email: 'sanxsandesh@gmail.com',
    emailVerified: true,
    displayName: 'Bookie Admin',
    isAdmin: true,
  };
  const checkedIn = await repo.verifyAdminCheckin(adminActor, {
    qrPayload: freeBooking.booking.qrPayload || undefined,
  });
  assert.equal(checkedIn.status, 'checked_in');
  await assert.rejects(
    () =>
      repo.verifyAdminCheckin(adminActor, {
        qrPayload: freeBooking.booking.qrPayload || undefined,
      }),
    (err: unknown) => (err as { status?: number }).status === 409
  );
});

test('ForgotPassword schemas and WebOTP SMS formatter validate phone, email, OTP, and password match', () => {
  assert.equal(
    ForgotPasswordRequestSchema.safeParse({ channel: 'phone', identifier: '+91 98765 43210' }).success,
    true
  );
  assert.equal(
    ForgotPasswordRequestSchema.safeParse({ channel: 'phone', identifier: '12345' }).success,
    false
  );
  assert.equal(
    ForgotPasswordRequestSchema.safeParse({ channel: 'email', identifier: 'player@example.com' }).success,
    true
  );
  assert.equal(
    VerifyResetOtpSchema.safeParse({ challengeId: 'rst_12345678', otp: '123456' }).success,
    true
  );
  assert.equal(
    ResetPasswordSchema.safeParse({
      resetToken: 'bookie.reset.v1.payload.signature',
      newPassword: 'NewPassword@2026',
      confirmPassword: 'DifferentPassword',
    }).success,
    false
  );
  assert.equal(
    ResetPasswordSchema.safeParse({
      resetToken: 'bookie.reset.v1.payload.signature',
      newPassword: 'NewPassword@2026',
      confirmPassword: 'NewPassword@2026',
    }).success,
    true
  );

  const smsBody = buildWebOtpSmsBody('482913', 'https://bookie.example.com');
  assert.ok(smsBody.includes('482913'));
  assert.ok(smsBody.includes('@bookie.example.com #482913'));
});

test('PasswordResetManager enforces HMAC OTP verification, attempt lockout, expiry, Gmail match, and single-use tokens', async () => {
  const manager = new PasswordResetManager();
  const now = 1_700_000_000_000;

  // 1. Phone OTP happy path + single-use token replay protection
  const ch = manager.createChallenge({
    uid: 'usr-reset-1',
    channel: 'phone',
    email: 'player@gmail.com',
    phone: '9880123456',
    fullName: 'Test Player',
    nowMs: now,
  });
  assert.match(ch.otp, /^\d{6}$/);

  const wrong = manager.verifyOtp(ch.challengeId, '000000', now + 1000);
  assert.equal(wrong.ok, false);

  const verified = manager.verifyOtp(ch.challengeId, ch.otp, now + 2000);
  assert.equal(verified.ok, true);
  if (!verified.ok) throw new Error('Expected OTP verification to succeed');

  const consumed1 = manager.consumeResetToken(verified.resetToken, now + 3000);
  assert.equal(consumed1.ok, true);
  if (consumed1.ok) assert.equal(consumed1.uid, 'usr-reset-1');

  // Replay must fail
  const consumed2 = manager.consumeResetToken(verified.resetToken, now + 4000);
  assert.equal(consumed2.ok, false);

  // 2. Attempt lockout after MAX_OTP_ATTEMPTS
  const chLock = manager.createChallenge({
    uid: 'usr-reset-2',
    channel: 'phone',
    email: '',
    phone: '9880123457',
    fullName: 'Lock Tester',
    nowMs: now,
  });
  for (let i = 0; i < MAX_OTP_ATTEMPTS; i++) {
    const attempt = manager.verifyOtp(chLock.challengeId, '999999', now + 1000);
    assert.equal(attempt.ok, false);
  }
  const lockedOut = manager.verifyOtp(chLock.challengeId, chLock.otp, now + 2000);
  assert.equal(lockedOut.ok, false);

  // 3. Expiry rejection
  const chExp = manager.createChallenge({
    uid: 'usr-reset-3',
    channel: 'phone',
    email: '',
    phone: '9880123458',
    fullName: 'Expiry Tester',
    nowMs: now,
  });
  const expiredRes = manager.verifyOtp(chExp.challengeId, chExp.otp, now + OTP_TTL_MS + 1000);
  assert.equal(expiredRes.ok, false);

  // 4. Email OTP verification + repository password update
  const chEmail = manager.createChallenge({
    uid: 'usr-reset-4',
    channel: 'email',
    email: 'owner@example.com',
    phone: '',
    fullName: 'Email Owner',
    nowMs: now,
  });
  assert.equal(manager.verifyOtp(chEmail.challengeId, '000000', now + 1000).ok, false);
  assert.equal(manager.verifyOtp(chEmail.challengeId, chEmail.otp, now + 1000).ok, true);

  // End-to-end repository lookup + password change (including formatted +91 phone normalization)
  const repo = new DemoMemoryRepository({ inMemoryOnly: true });
  const created = await repo.registerWithCredentials({
    fullName: 'Reset User',
    phone: '+91 98451 12233',
    email: 'reset.user@example.com',
    password: 'OldPassword123',
  });
  assert.equal(created.user.phone, '9845112233');
  assert.equal(created.user.role, 'player');

  const foundPhone = await repo.findAccountByRecoveryChannel('phone', '+91 98451-12233');
  assert.equal(foundPhone?.uid, created.user.uid);
  const foundEmail = await repo.findAccountByRecoveryChannel('email', 'reset.user@example.com');
  assert.equal(foundEmail?.uid, created.user.uid);

  await repo.resetAccountPassword(created.user.uid, 'BrandNewPass@2026');
  await assert.rejects(
    () => repo.loginWithCredentials('9845112233', 'OldPassword123'),
    (err: unknown) => (err as { status?: number }).status === 401
  );
  const signedInNew = await repo.loginWithCredentials('+91 98451 12233', 'BrandNewPass@2026');
  assert.equal(signedInNew.user.uid, created.user.uid);
});

test('sendBookingConfirmationEmail returns safe fallback without throwing when email providers are unconfigured', async () => {
  const result = await sendBookingConfirmationEmail(
    {
      id: 'BK-SAFE-01',
      uid: 'usr-1',
      userName: 'Ananya Rao',
      userEmail: 'ananya@example.com',
      userPhone: '9845012345',
      groundId: 'ground-koramangala',
      groundName: 'Koramangala Turf',
      groundArea: 'Koramangala',
      groundCoordinates: { lat: 12.9352, lng: 77.6245 },
      sport: 'Cricket',
      dateIST: '2026-12-10',
      slotIds: ['2026-12-10_1800'],
      startTime: '18:00',
      endTime: '19:00',
      hours: 1,
      amountInPaise: 80000,
      amountInRupees: 800,
      costPerPlayer: 800,
      isOpenMatch: false,
      maxPlayers: 1,
      joinedPlayers: [{ uid: 'usr-1', displayName: 'Ananya' }],
      status: 'confirmed',
      paymentMode: 'cash',
      paymentStatus: 'cash_on_arrival',
      gatewayOrderId: null,
      gatewayPaymentId: 'cash_1',
      checkinPin: '4821',
      qrPayload: 'bookie.qr.v1.sample',
      checkedInAt: null,
      emailStatus: 'pending',
      emailSentAt: null,
      emailHtmlPreview: null,
      holdExpiresAt: null,
      createdAt: '2026-12-06T12:00:00+05:30',
      updatedAt: '2026-12-06T12:00:00+05:30',
    },
    'en'
  );
  assert.equal(result.emailSent, false);
  assert.equal(result.emailStatus, 'preview_only');
  assert.ok(result.emailHtmlPreview.includes('BK-SAFE-01'));
  assert.ok(result.emailHtmlPreview.includes('4821'));
});

test('DemoMemoryRepository enforces 2-unpaid-booking cap, cross-ground overlap rejection, and user suspension', async () => {
  const repo = new DemoMemoryRepository({ inMemoryOnly: true });
  await repo.ensureSeedDataAndRollingSlots();
  const dates = getRollingISTDates(7);
  const futureDate1 = dates[5];
  const futureDate2 = dates[6];
  const dummyOrderFactory = async (amount: number, id: string) => ({
    id: `order_${id}`,
    amount,
    currency: 'INR',
    keyId: null,
    sandbox: true,
  });

  const reg = await repo.registerWithCredentials({
    fullName: 'Anti Abuse Player',
    email: 'antiabuse@example.com',
    phone: '9876501234',
    password: 'StrongPassword1',
  });
  const actor = {
    uid: reg.user.uid,
    email: reg.user.email,
    emailVerified: true,
    displayName: reg.user.fullName,
    isAdmin: false,
  };

  // 1st upcoming cash booking on ground-indiranagar at 08:00
  const b1 = await repo.holdBooking(
    actor,
    {
      groundId: 'ground-indiranagar',
      dateIST: futureDate1,
      slotIds: [`${futureDate1}_0800`],
      sport: 'Football',
      isOpenMatch: false,
      maxPlayers: 6,
      paymentMode: 'cash',
    },
    dummyOrderFactory
  );
  assert.equal(b1.booking.status, 'confirmed');

  // Overlapping slot at exact same date & hour on a DIFFERENT ground must fail with 409
  await assert.rejects(
    () =>
      repo.holdBooking(
        actor,
        {
          groundId: 'ground-jayanagar',
          dateIST: futureDate1,
          slotIds: [`${futureDate1}_0800`],
          sport: 'Badminton',
          isOpenMatch: false,
          maxPlayers: 4,
          paymentMode: 'cash',
        },
        dummyOrderFactory
      ),
    (err: unknown) =>
      (err as { status?: number; code?: string }).status === 409 &&
      (err as { code?: string }).code === 'OVERLAPPING_SLOT_BOOKING'
  );

  // 2nd upcoming cash booking on a different date/hour succeeds
  const b2 = await repo.holdBooking(
    actor,
    {
      groundId: 'ground-jayanagar',
      dateIST: futureDate2,
      slotIds: [`${futureDate2}_0900`],
      sport: 'Badminton',
      isOpenMatch: false,
      maxPlayers: 4,
      paymentMode: 'cash',
    },
    dummyOrderFactory
  );
  assert.equal(b2.booking.status, 'confirmed');

  // 3rd upcoming unpaid booking across grounds must fail atomically with 409
  await assert.rejects(
    () =>
      repo.holdBooking(
        actor,
        {
          groundId: 'ground-indiranagar',
          dateIST: futureDate2,
          slotIds: [`${futureDate2}_1100`],
          sport: 'Football',
          isOpenMatch: false,
          maxPlayers: 6,
          paymentMode: 'cash',
        },
        dummyOrderFactory
      ),
    (err: unknown) =>
      (err as { status?: number; code?: string }).status === 409 &&
      (err as { code?: string }).code === 'ACTIVE_UNPAID_LIMIT_EXCEEDED'
  );

  // Admin suspends user -> isUserBanned=true, login=403, holdBooking=403, adminLogs recorded
  const adminActor = {
    uid: 'admin-primary-1',
    email: 'sanxsandesh@gmail.com',
    emailVerified: true,
    displayName: 'Bookie Admin',
    isAdmin: true,
  };
  const banned = await repo.setUserBanStatus(adminActor, reg.user.uid, true, 'Repeated no-shows');
  assert.equal(banned.isBanned, true);
  assert.equal(await repo.isUserBanned(reg.user.uid), true);

  await assert.rejects(
    () => repo.loginWithCredentials('antiabuse@example.com', 'StrongPassword1'),
    (err: unknown) =>
      (err as { status?: number; message?: string }).status === 403 &&
      (err as { message?: string }).message === 'Account suspended'
  );

  const overview = await repo.getAdminOverview();
  assert.ok(overview.logs.some((l) => l.type === 'user_ban' && l.message.includes('Suspended')));

  // Unsuspend restores login
  const unbanned = await repo.setUserBanStatus(adminActor, reg.user.uid, false);
  assert.equal(unbanned.isBanned, false);
  const relogin = await repo.loginWithCredentials('antiabuse@example.com', 'StrongPassword1');
  assert.equal(relogin.user.uid, reg.user.uid);
});

test('isCorsOriginAllowed enforces strict production ALLOWED_ORIGINS and same-origin fallback', () => {
  assert.deepEqual(parseAllowedOrigins('https://a.example.com/, *, https://b.example.com'), [
    'https://a.example.com',
    'https://b.example.com',
  ]);

  // Production with ALLOWED_ORIGINS set
  assert.equal(
    isCorsOriginAllowed('https://bookie.example.com', {
      isProd: true,
      allowedOrigins: ['https://bookie.example.com'],
      appUrl: 'https://bookie.example.com',
      requestHost: 'bookie.example.com',
    }),
    true
  );
  assert.equal(
    isCorsOriginAllowed('https://evil.example.com', {
      isProd: true,
      allowedOrigins: ['https://bookie.example.com'],
      appUrl: 'https://bookie.example.com',
      requestHost: 'bookie.example.com',
    }),
    false
  );
  assert.equal(
    isCorsOriginAllowed('*', {
      isProd: true,
      allowedOrigins: ['https://bookie.example.com'],
      appUrl: 'https://bookie.example.com',
      requestHost: 'bookie.example.com',
    }),
    false
  );

  // Production with ALLOWED_ORIGINS unset -> strictly same-origin only
  assert.equal(
    isCorsOriginAllowed('https://my-app.run.app', {
      isProd: true,
      allowedOrigins: [],
      appUrl: 'http://localhost:3000',
      requestHost: 'my-app.run.app',
    }),
    true
  );
  assert.equal(
    isCorsOriginAllowed('https://other-app.run.app', {
      isProd: true,
      allowedOrigins: [],
      appUrl: 'http://localhost:3000',
      requestHost: 'my-app.run.app',
    }),
    false
  );
});

test('AdminLockoutManager locks out after 5 consecutive failures for 15 minutes', () => {
  const manager = new AdminLockoutManager();
  const t0 = 1_750_000_000_000;
  for (let i = 1; i < ADMIN_LOCKOUT_MAX_ATTEMPTS; i++) {
    const state = manager.recordFailure('203.0.113.10', 'admin@example.com', t0 + i * 1000);
    assert.equal(state.locked, false);
    assert.equal(state.failures, i);
  }
  const fifth = manager.recordFailure('203.0.113.10', 'admin@example.com', t0 + 5000);
  assert.equal(fifth.locked, true);
  assert.ok(fifth.retryAfterSec >= 890);

  // Still locked after 10 minutes
  const checkMid = manager.check('203.0.113.10', 'admin@example.com', t0 + 5000 + 10 * 60 * 1000);
  assert.equal(checkMid.locked, true);

  // Unlocked after 15 minutes
  const checkAfter = manager.check(
    '203.0.113.10',
    'admin@example.com',
    t0 + 5000 + ADMIN_LOCKOUT_DURATION_MS + 1000
  );
  assert.equal(checkAfter.locked, false);
});

test('verifyTurnstileToken bypasses when unconfigured and verifies when enabled', async () => {
  const bypassed = await verifyTurnstileToken(undefined, '127.0.0.1', {
    enabled: false,
    secretKey: null,
  });
  assert.equal(bypassed.ok, true);
  assert.equal(bypassed.bypassed, true);

  const missingToken = await verifyTurnstileToken('', '127.0.0.1', {
    enabled: true,
    secretKey: 'test-secret',
  });
  assert.equal(missingToken.ok, false);
  assert.equal(missingToken.bypassed, false);

  const mockFetchOk = (async () =>
    new Response(JSON.stringify({ success: true }), { status: 200 })) as unknown as typeof fetch;
  const verified = await verifyTurnstileToken('valid-cf-token', '127.0.0.1', {
    enabled: true,
    secretKey: 'test-secret',
    fetchImpl: mockFetchOk,
  });
  assert.equal(verified.ok, true);
  assert.equal(verified.bypassed, false);

  const mockFetchFail = (async () =>
    new Response(JSON.stringify({ success: false }), { status: 200 })) as unknown as typeof fetch;
  const rejected = await verifyTurnstileToken('bad-cf-token', '127.0.0.1', {
    enabled: true,
    secretKey: 'test-secret',
    fetchImpl: mockFetchFail,
  });
  assert.equal(rejected.ok, false);
});
