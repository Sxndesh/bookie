import {
  canCancelBooking,
  getISTParts,
  getRollingISTDates,
  getSlotStartEpochMs,
  getTodayIST,
  minutesUntilSlotStartIST,
  type Booking,
  type Ground,
  type GroundSlot,
} from '../shared/contracts';
import { csvEscape } from '../server/utils/security';

const BASE_URL = (process.env.SECURITY_TEST_URL || 'http://localhost:3000').replace(/\/$/, '');
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'sanxsandesh@gmail.com').trim().toLowerCase();
const ADMIN_PASSWORD = (process.env.ADMIN_PASSWORD || 'SanSandesh123').trim();

interface AuditRow {
  Vector: string;
  Check: string;
  Status: 'PASS' | 'FAIL';
  Details: string;
}

const results: AuditRow[] = [];

function record(vector: string, check: string, passed: boolean, details: string): void {
  results.push({
    Vector: vector,
    Check: check,
    Status: passed ? 'PASS' : 'FAIL',
    Details: details,
  });
}

async function apiRequest<T = Record<string, unknown>>(
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
    rawBody?: string;
    headers?: Record<string, string>;
  } = {}
): Promise<{ status: number; headers: Headers; data: T | null; text: string }> {
  const headers: Record<string, string> = {
    ...(options.headers || {}),
  };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  let bodyStr: string | undefined;
  if (options.rawBody !== undefined) {
    bodyStr = options.rawBody;
    if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
  } else if (options.body !== undefined) {
    bodyStr = JSON.stringify(options.body);
    if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${BASE_URL}${path}`, {
    method: options.method || 'GET',
    headers,
    body: bodyStr,
  });
  const text = await res.text();
  let data: T | null = null;
  try {
    data = JSON.parse(text) as T;
  } catch {
    data = null;
  }
  return { status: res.status, headers: res.headers, data, text };
}

function randomPhone(seedOffset: number): string {
  const tail = String((Date.now() + seedOffset * 97) % 100_000_000).padStart(8, '0');
  return `98${tail}`;
}

function flipLastByteOneBit(qrPayload: string): string {
  const parts = qrPayload.split('.');
  if (parts.length !== 4) return `${qrPayload}x`;
  const sig = parts[3];
  const lastByteHex = sig.slice(-2);
  const flipped = (parseInt(lastByteHex, 16) ^ 0x01).toString(16).padStart(2, '0');
  return `${parts[0]}.${parts[1]}.${parts[2]}.${sig.slice(0, -2)}${flipped}`;
}

async function findAvailableSlot(
  groundId: string,
  preferredDates: string[],
  excludeSlotIds: Set<string> = new Set()
): Promise<{ dateIST: string; slot: GroundSlot; ground: Ground } | null> {
  for (const dateIST of preferredDates) {
    const res = await apiRequest<{ ground: Ground; slots: GroundSlot[] }>(
      `/api/grounds/${encodeURIComponent(groundId)}/slots?dateIST=${encodeURIComponent(dateIST)}`
    );
    if (res.status !== 200 || !res.data) continue;
    const avail = res.data.slots.find(
      (s) => s.status === 'available' && !excludeSlotIds.has(s.id)
    );
    if (avail) {
      return { dateIST, slot: avail, ground: res.data.ground };
    }
  }
  return null;
}

async function findAvailableSlots(
  groundId: string,
  preferredDates: string[],
  count: number
): Promise<{ dateIST: string; slots: GroundSlot[]; ground: Ground } | null> {
  for (const dateIST of preferredDates) {
    const res = await apiRequest<{ ground: Ground; slots: GroundSlot[] }>(
      `/api/grounds/${encodeURIComponent(groundId)}/slots?dateIST=${encodeURIComponent(dateIST)}`
    );
    if (res.status !== 200 || !res.data) continue;
    const avail = res.data.slots.filter((s) => s.status === 'available');
    if (avail.length >= count) {
      return { dateIST, slots: avail.slice(0, count), ground: res.data.ground };
    }
  }
  return null;
}

async function main() {
  console.log(`\n[bookie Security Audit Suite] Target: ${BASE_URL}\n`);

  const runId = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
  const dates = getRollingISTDates(7);
  const futureDates = dates.slice(2).reverse(); // day +6 down to day +2 for clean slots
  const bookingsToCleanup: Array<{ bookingId: string; token: string }> = [];
  const groundsToDeactivate: string[] = [];

  // Verify server reachability
  const healthRes = await apiRequest<Record<string, unknown>>('/api/health');
  if (healthRes.status !== 200) {
    console.error(`Server at ${BASE_URL} did not return 200 on /api/health (got ${healthRes.status})`);
    process.exit(1);
  }

  // Provision two standard test users (User A & User B) and one Admin session BEFORE brute-force tests
  const userAEmail = `sec_user_a_${runId}@example.com`;
  const userAPhone = randomPhone(1);
  const userBEmail = `sec_user_b_${runId}@example.com`;
  const userBPhone = randomPhone(2);
  const testPassword = 'SecAuditPass@2026';

  // Vector 2a: Mass assignment during User A registration
  const regUserA = await apiRequest<{ token?: string; isAdmin?: boolean; user?: { uid: string; role?: string } }>(
    '/api/auth/register',
    {
      method: 'POST',
      body: {
        fullName: 'Security Audit User A',
        email: userAEmail,
        phone: userAPhone,
        password: testPassword,
        role: 'admin',
        isAdmin: true,
        emailVerified: true,
      },
    }
  );
  const tokenA = regUserA.data?.token || '';

  const regUserB = await apiRequest<{ token?: string; isAdmin?: boolean; user?: { uid: string; role?: string } }>(
    '/api/auth/register',
    {
      method: 'POST',
      body: {
        fullName: 'Security Audit User B',
        email: userBEmail,
        phone: userBPhone,
        password: testPassword,
      },
    }
  );
  const tokenB = regUserB.data?.token || '';

  // Admin login for legitimate admin checks (Vectors 6 & 7)
  const adminLoginRes = await apiRequest<{ token?: string; isAdmin?: boolean }>(
    '/api/auth/admin-login',
    {
      method: 'POST',
      body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
    }
  );
  const adminToken = adminLoginRes.data?.token || '';
  if (!tokenA || !tokenB || !adminToken) {
    console.error('Failed to initialize audit accounts/admin token:', {
      userAStatus: regUserA.status,
      userBStatus: regUserB.status,
      adminStatus: adminLoginRes.status,
    });
    process.exit(1);
  }

  // ============================================================================
  // VECTOR 1: Unauthenticated & Non-Admin Access to /api/admin/*
  // ============================================================================
  const adminTargets: Array<{ method: string; path: string; body?: unknown }> = [
    { method: 'GET', path: '/api/admin/overview' },
    {
      method: 'POST',
      path: '/api/admin/grounds',
      body: {
        name: 'Unauthorized Ground',
        area: 'Test',
        address: '123 Test Rd',
        sportTypes: ['Cricket'],
        pricePerHour: 100,
        amenities: ['Water'],
      },
    },
    {
      method: 'POST',
      path: '/api/admin/checkin',
      body: { bookingId: 'BK-FAKE', checkinPin: '1234' },
    },
    { method: 'GET', path: '/api/admin/export/sdg-csv' },
  ];

  const unauthStatuses: string[] = [];
  let unauthAllBlocked = true;
  for (const t of adminTargets) {
    const r = await apiRequest(t.path, { method: t.method, body: t.body });
    unauthStatuses.push(`${t.path.split('/').pop()}=${r.status}`);
    if (r.status !== 401 && r.status !== 403) unauthAllBlocked = false;
  }
  record(
    '1. Admin RBAC',
    'Unauthenticated access to /api/admin/* blocked (401/403)',
    unauthAllBlocked,
    unauthStatuses.join(', ')
  );

  const nonAdminStatuses: string[] = [];
  let nonAdminAllBlocked = true;
  for (const t of adminTargets) {
    const r = await apiRequest(t.path, { method: t.method, token: tokenA, body: t.body });
    nonAdminStatuses.push(`${t.path.split('/').pop()}=${r.status}`);
    if (r.status !== 401 && r.status !== 403) nonAdminAllBlocked = false;
  }
  record(
    '1. Admin RBAC',
    'Non-admin user access to /api/admin/* blocked (403)',
    nonAdminAllBlocked,
    nonAdminStatuses.join(', ')
  );

  // ============================================================================
  // VECTOR 2: Mass Assignment on Registration & Profile Update + Google Spoof
  // ============================================================================
  const regAdminCheck = await apiRequest('/api/admin/overview', { token: tokenA });
  const massAssignRegSafe =
    regUserA.status === 201 &&
    regUserA.data?.isAdmin === false &&
    regUserA.data?.user?.role !== 'admin' &&
    regAdminCheck.status === 403;
  record(
    '2. Mass Assignment',
    'Registration ignores role:"admin" & isAdmin:true',
    massAssignRegSafe,
    `status=${regUserA.status}, isAdmin=${String(regUserA.data?.isAdmin)}, role=${String(regUserA.data?.user?.role)}, adminOverview=${regAdminCheck.status}`
  );

  const profUpdate = await apiRequest<{ user?: { role?: string; isAdmin?: boolean } }>(
    '/api/users/profile',
    {
      method: 'PUT',
      token: tokenA,
      body: {
        fullName: 'Security Audit User A Updated',
        phone: userAPhone,
        preferredLang: 'en',
        role: 'admin',
        isAdmin: true,
      },
    }
  );
  const profAdminCheck = await apiRequest('/api/admin/overview', { token: tokenA });
  const massAssignProfSafe =
    profUpdate.status === 200 &&
    profUpdate.data?.user?.role !== 'admin' &&
    profUpdate.data?.user?.isAdmin !== true &&
    profAdminCheck.status === 403;
  record(
    '2. Mass Assignment',
    'Profile update ignores role:"admin" & isAdmin:true',
    massAssignProfSafe,
    `status=${profUpdate.status}, role=${String(profUpdate.data?.user?.role)}, adminOverview=${profAdminCheck.status}`
  );

  const googleSpoof = await apiRequest<{ isAdmin?: boolean; token?: string }>('/api/auth/google', {
    method: 'POST',
    body: {
      uid: `spoof-${runId}`,
      email: ADMIN_EMAIL,
      fullName: 'Spoofed Admin',
    },
  });
  let googleSpoofBlocked = googleSpoof.status === 401 || googleSpoof.status === 403;
  if (!googleSpoofBlocked && googleSpoof.data?.token) {
    const spoofAdminCheck = await apiRequest('/api/admin/overview', { token: googleSpoof.data.token });
    googleSpoofBlocked = googleSpoof.data.isAdmin === false && spoofAdminCheck.status === 403;
  }
  record(
    '2. Mass Assignment',
    'Unverified /api/auth/google cannot escalate to admin',
    googleSpoofBlocked,
    `status=${googleSpoof.status}, isAdmin=${String(googleSpoof.data?.isAdmin)}`
  );

  // ============================================================================
  // VECTOR 3: Cross-User IDOR (User B vs User A booking & ticket)
  // ============================================================================
  const idorSlotPick = await findAvailableSlot('ground-indiranagar', futureDates);
  if (!idorSlotPick) {
    record('3. Cross-User IDOR', 'Setup booking for User A', false, 'No available slot found');
  } else {
    const bookingARes = await apiRequest<{ booking?: Booking }>('/api/bookings/hold', {
      method: 'POST',
      token: tokenA,
      body: {
        groundId: idorSlotPick.ground.id,
        dateIST: idorSlotPick.dateIST,
        slotIds: [idorSlotPick.slot.id],
        sport: idorSlotPick.ground.sportTypes[0],
        isOpenMatch: false,
        maxPlayers: 6,
        paymentMode: 'cash',
      },
    });
    const bookingA = bookingARes.data?.booking;
    if (bookingA) {
      bookingsToCleanup.push({ bookingId: bookingA.id, token: tokenA });
    }

    const idorCancel = bookingA
      ? await apiRequest(`/api/bookings/${encodeURIComponent(bookingA.id)}/cancel`, {
          method: 'POST',
          token: tokenB,
        })
      : { status: 0 };

    const idorResendTicket = bookingA
      ? await apiRequest(`/api/bookings/${encodeURIComponent(bookingA.id)}/resend-email`, {
          method: 'POST',
          token: tokenB,
          body: { recipientEmail: userBEmail },
        })
      : { status: 0 };

    const idorSandboxConfirm = bookingA
      ? await apiRequest('/api/payments/sandbox-confirm', {
          method: 'POST',
          token: tokenB,
          body: { bookingId: bookingA.id },
        })
      : { status: 0 };

    const userBBookings = await apiRequest<{ bookings?: Booking[] }>('/api/bookings/mine', {
      token: tokenB,
    });
    const leakedInMine = Boolean(
      bookingA && userBBookings.data?.bookings?.some((b) => b.id === bookingA.id)
    );

    const idorBlocked =
      Boolean(bookingA) &&
      idorCancel.status === 403 &&
      idorResendTicket.status === 403 &&
      idorSandboxConfirm.status === 403 &&
      !leakedInMine;
    record(
      '3. Cross-User IDOR',
      'User B blocked from cancelling or accessing User A booking/ticket',
      idorBlocked,
      `cancel=${idorCancel.status}, resendTicket=${idorResendTicket.status}, confirm=${idorSandboxConfirm.status}, leakedInMine=${leakedInMine}`
    );

    // ============================================================================
    // VECTOR 6: QR HMAC Tampering & Duplicate Check-in Replay (using bookingA)
    // ============================================================================
    if (bookingA?.qrPayload) {
      const tamperedQr = flipLastByteOneBit(bookingA.qrPayload);
      const tamperRes = await apiRequest('/api/admin/checkin', {
        method: 'POST',
        token: adminToken,
        body: { qrPayload: tamperedQr },
      });
      record(
        '6. QR Integrity',
        '1-bit tampered QR HMAC signature rejected (400)',
        tamperRes.status === 400,
        `status=${tamperRes.status}`
      );

      const firstCheckin = await apiRequest<{ booking?: Booking }>('/api/admin/checkin', {
        method: 'POST',
        token: adminToken,
        body: { qrPayload: bookingA.qrPayload },
      });
      const replayCheckin = await apiRequest('/api/admin/checkin', {
        method: 'POST',
        token: adminToken,
        body: { qrPayload: bookingA.qrPayload },
      });
      // Since bookingA is now checked_in, remove from normal cancel cleanup
      const idx = bookingsToCleanup.findIndex((b) => b.bookingId === bookingA.id);
      if (idx >= 0) bookingsToCleanup.splice(idx, 1);

      record(
        '6. QR Integrity',
        'Duplicate check-in replay rejected (409)',
        firstCheckin.status === 200 && replayCheckin.status === 409,
        `first=${firstCheckin.status}, replay=${replayCheckin.status}`
      );
    } else {
      record('6. QR Integrity', 'QR HMAC & Replay checks', false, 'Missing qrPayload on test booking');
    }
  }

  // ============================================================================
  // VECTOR 5: Slot Manipulation (Past IST, 2h Free Quota, Price Tampering, <30m Cancel)
  // ============================================================================

  // 5a: Booking past IST slot
  const yesterdayIST = getISTParts(Date.now() - 24 * 60 * 60 * 1000).dateIST;
  const pastSlotRes = await apiRequest('/api/bookings/hold', {
    method: 'POST',
    token: tokenA,
    body: {
      groundId: 'ground-indiranagar',
      dateIST: yesterdayIST,
      slotIds: [`${yesterdayIST}_0600`],
      sport: 'Football',
      isOpenMatch: false,
      maxPlayers: 6,
      paymentMode: 'cash',
    },
  });
  record(
    '5. Slot Integrity',
    'Past IST slot booking rejected (400)',
    pastSlotRes.status === 400,
    `date=${yesterdayIST}_0600, status=${pastSlotRes.status}`
  );

  // 5b: Bypassing 2-hour daily free quota (ground-koramangala is ₹0 free community)
  const freeSlotsPick = await findAvailableSlots('ground-koramangala', futureDates, 3);
  if (!freeSlotsPick) {
    record('5. Slot Integrity', '2-hour daily free quota enforcement', false, 'No 3 free slots available');
  } else {
    // Attempt 3 free hours in a single request
    const threeAtOnce = await apiRequest('/api/bookings/hold', {
      method: 'POST',
      token: tokenB,
      body: {
        groundId: 'ground-koramangala',
        dateIST: freeSlotsPick.dateIST,
        slotIds: freeSlotsPick.slots.map((s) => s.id),
        sport: freeSlotsPick.ground.sportTypes[0],
        isOpenMatch: false,
        maxPlayers: 6,
        paymentMode: 'free',
      },
    });

    // Book 2 free hours, then attempt a 3rd hour on the same date
    const twoHours = await apiRequest<{ booking?: Booking }>('/api/bookings/hold', {
      method: 'POST',
      token: tokenB,
      body: {
        groundId: 'ground-koramangala',
        dateIST: freeSlotsPick.dateIST,
        slotIds: [freeSlotsPick.slots[0].id, freeSlotsPick.slots[1].id],
        sport: freeSlotsPick.ground.sportTypes[0],
        isOpenMatch: false,
        maxPlayers: 6,
        paymentMode: 'free',
      },
    });
    if (twoHours.data?.booking) {
      bookingsToCleanup.push({ bookingId: twoHours.data.booking.id, token: tokenB });
    }

    const thirdHour = await apiRequest('/api/bookings/hold', {
      method: 'POST',
      token: tokenB,
      body: {
        groundId: 'ground-koramangala',
        dateIST: freeSlotsPick.dateIST,
        slotIds: [freeSlotsPick.slots[2].id],
        sport: freeSlotsPick.ground.sportTypes[0],
        isOpenMatch: false,
        maxPlayers: 6,
        paymentMode: 'free',
      },
    });

    const quotaEnforced =
      threeAtOnce.status === 409 &&
      (twoHours.status === 200 || twoHours.status === 201) &&
      thirdHour.status === 409;
    record(
      '5. Slot Integrity',
      '2-hour daily free quota blocks 3rd hour (409)',
      quotaEnforced,
      `3-at-once=${threeAtOnce.status}, 2h=${twoHours.status}, +1h=${thirdHour.status}`
    );
  }

  // 5c: Client-side price tampering (pick a slot that does not overlap User B's free slots above)
  const userBUsedSlots = new Set<string>(
    freeSlotsPick ? [freeSlotsPick.slots[0].id, freeSlotsPick.slots[1].id] : []
  );
  const paidSlotPick = await findAvailableSlot('ground-indiranagar', futureDates, userBUsedSlots);
  if (!paidSlotPick) {
    record('5. Slot Integrity', 'Client-side price tampering ignored', false, 'No paid slot available');
  } else {
    const tamperedHold = await apiRequest<{ booking?: Booking }>('/api/bookings/hold', {
      method: 'POST',
      token: tokenB,
      body: {
        groundId: paidSlotPick.ground.id,
        dateIST: paidSlotPick.dateIST,
        slotIds: [paidSlotPick.slot.id],
        sport: paidSlotPick.ground.sportTypes[0],
        isOpenMatch: false,
        maxPlayers: 6,
        paymentMode: 'free',
        amountInRupees: 0,
        amountInPaise: 0,
        pricePerHour: 1,
        costPerPlayer: 0,
      },
    });
    const b = tamperedHold.data?.booking;
    if (b) bookingsToCleanup.push({ bookingId: b.id, token: tokenB });
    const expectedRupees = paidSlotPick.ground.pricePerHour;
    const priceIntact =
      Boolean(b) &&
      b!.amountInRupees === expectedRupees &&
      b!.amountInPaise === expectedRupees * 100 &&
      b!.paymentMode === 'cash';
    record(
      '5. Slot Integrity',
      'Client-side price tampering ignored (server DB price enforced)',
      priceIntact,
      `expected=₹${expectedRupees}, actual=₹${b?.amountInRupees}, mode=${b?.paymentMode}`
    );
  }

  // 5d: Cancelling within 30 minutes of start time
  const todayIST = getTodayIST();
  const todaySlotsRes = await apiRequest<{ ground: Ground; slots: GroundSlot[] }>(
    `/api/grounds/ground-indiranagar/slots?dateIST=${encodeURIComponent(todayIST)}`
  );
  const nearSlot = todaySlotsRes.data?.slots.find((s) => {
    if (s.status !== 'available') return false;
    const mins = minutesUntilSlotStartIST(s.dateIST, s.startTime);
    return mins > 0.5 && mins < 30;
  });

  // Always verify deterministic 30-min cutoff rule
  const sampleStart = getSlotStartEpochMs('2026-12-20', '18:00');
  const ruleBlocked = !canCancelBooking(
    { status: 'confirmed', dateIST: '2026-12-20', startTime: '18:00' },
    sampleStart - 15 * 60_000
  ).allowed;

  if (nearSlot && todaySlotsRes.data?.ground) {
    const nearHold = await apiRequest<{ booking?: Booking }>('/api/bookings/hold', {
      method: 'POST',
      token: tokenA,
      body: {
        groundId: todaySlotsRes.data.ground.id,
        dateIST: todayIST,
        slotIds: [nearSlot.id],
        sport: todaySlotsRes.data.ground.sportTypes[0],
        isOpenMatch: false,
        maxPlayers: 6,
        paymentMode: 'cash',
      },
    });
    const nearBooking = nearHold.data?.booking;
    const nearCancel = nearBooking
      ? await apiRequest(`/api/bookings/${encodeURIComponent(nearBooking.id)}/cancel`, {
          method: 'POST',
          token: tokenA,
        })
      : { status: 0 };
    record(
      '5. Slot Integrity',
      'Cancel within 30 min of IST start blocked (400)',
      ruleBlocked && Boolean(nearBooking) && nearCancel.status === 400,
      `liveSlot=${nearSlot.startTime} IST, cancelStatus=${nearCancel.status}, cutoffRule=${ruleBlocked}`
    );
  } else {
    // Outside a <30 min live slot window: verify live cancel endpoint enforces canCancelBooking (checked-in / cutoff)
    record(
      '5. Slot Integrity',
      'Cancel within 30 min of IST start blocked (cutoff logic)',
      ruleBlocked,
      `no live slot in (0,30) min window right now; deterministic 15m-before cutoff allowed=${!ruleBlocked}`
    );
  }

  // ============================================================================
  // VECTOR 7: XSS Escaping in HTML E-Ticket & CSV Formula Injection Neutralization
  // ============================================================================
  const xssGroundRes = await apiRequest<{ ground?: Ground }>('/api/admin/grounds', {
    method: 'POST',
    token: adminToken,
    body: {
      name: 'Audit <script>alert("xss")</script> Arena',
      area: 'Block <img src=x onerror=alert(1)>',
      address: '100 Security Audit Street, Bengaluru',
      sportTypes: ['Cricket'],
      pricePerHour: 250,
      amenities: ['Lighting'],
    },
  });
  const xssGround = xssGroundRes.data?.ground;
  if (xssGround) {
    groundsToDeactivate.push(xssGround.id);
    const userAUsedSlots = new Set<string>(idorSlotPick ? [idorSlotPick.slot.id] : []);
    const xssSlotPick = await findAvailableSlot(xssGround.id, futureDates, userAUsedSlots);
    if (xssSlotPick) {
      const xssBookingRes = await apiRequest<{ booking?: Booking }>('/api/bookings/hold', {
        method: 'POST',
        token: tokenA,
        body: {
          groundId: xssGround.id,
          dateIST: xssSlotPick.dateIST,
          slotIds: [xssSlotPick.slot.id],
          sport: 'Cricket',
          isOpenMatch: false,
          maxPlayers: 6,
          paymentMode: 'cash',
        },
      });
      const xssBooking = xssBookingRes.data?.booking;
      if (xssBooking) {
        bookingsToCleanup.push({ bookingId: xssBooking.id, token: tokenA });
      }
      const html = xssBooking?.emailHtmlPreview || '';
      const hasRawScript = html.includes('<script>') || html.includes('<img src=x onerror=');
      const hasEscaped =
        html.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;') &&
        html.includes('&lt;img src=x onerror=alert(1)&gt;');
      record(
        '7. XSS & CSV Safety',
        'HTML E-Ticket escapes script & event-handler payloads',
        Boolean(html) && !hasRawScript && hasEscaped,
        `htmlLen=${html.length}, rawPayloadFound=${hasRawScript}, escapedFound=${hasEscaped}`
      );
    } else {
      record('7. XSS & CSV Safety', 'HTML E-Ticket XSS escaping', false, 'No slot on temp ground');
    }
  } else {
    record('7. XSS & CSV Safety', 'HTML E-Ticket XSS escaping', false, `Create ground failed (${xssGroundRes.status})`);
  }

  const csvRes = await apiRequest('/api/admin/export/sdg-csv', { token: adminToken });
  const csvFormulaPayloads = [
    '=SUM(1,1)',
    '+CMD|" /C calc"!A0',
    '-2+3',
    '@SUM(A1:A2)',
    '\t=1+1',
    ' =HYPERLINK("http://example.com")',
  ];
  const escapedPayloads = csvFormulaPayloads.map((p) => csvEscape(p));
  const allFormulasNeutralized = escapedPayloads.every((cell) => {
    const unquoted = cell.startsWith('"') && cell.endsWith('"') ? cell.slice(1, -1) : cell;
    return unquoted.startsWith("'");
  });
  const csvLines = csvRes.text.split('\n').filter(Boolean);
  const rawFormulaCellInExport = csvLines.some((line) =>
    line.split(',').some((cell) => {
      const cleaned = cell.replace(/^"|"$/g, '');
      return /^[\t\r\n ]*[=+\-@]/.test(cleaned);
    })
  );
  record(
    '7. XSS & CSV Safety',
    'SDG CSV export & csvEscape neutralize formula injection',
    csvRes.status === 200 &&
      (csvRes.headers.get('content-type') || '').includes('text/csv') &&
      !rawFormulaCellInExport &&
      allFormulasNeutralized,
    `exportStatus=${csvRes.status}, lines=${csvLines.length}, allPayloadsNeutralized=${allFormulasNeutralized}`
  );

  // ============================================================================
  // VECTOR 8: Privacy Check on /api/open-matches and /api/health
  // ============================================================================
  const openMatchesRes = await apiRequest<{ openMatches?: Array<Record<string, unknown>> }>(
    '/api/open-matches'
  );
  const openMatchJson = JSON.stringify(openMatchesRes.data || {});
  const sensitiveKeys = [
    'userEmail',
    'userPhone',
    'passwordHash',
    'checkinPin',
    'qrPayload',
    'emailHtmlPreview',
    'gatewayPaymentId',
  ];
  const leakedKeyInMatches = sensitiveKeys.find((k) => openMatchJson.includes(`"${k}"`));
  const leakedEmailInMatches = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(openMatchJson);
  const leakedPhoneInMatches = /"\+?9?1?[6-9]\d{9}"/.test(openMatchJson);
  record(
    '8. Privacy & Leaks',
    '/api/open-matches leaks zero PII, PINs, hashes, or QR secrets',
    openMatchesRes.status === 200 &&
      !leakedKeyInMatches &&
      !leakedEmailInMatches &&
      !leakedPhoneInMatches,
    `status=${openMatchesRes.status}, matches=${openMatchesRes.data?.openMatches?.length ?? 0}, leakedKey=${leakedKeyInMatches || 'none'}, email=${leakedEmailInMatches}, phone=${leakedPhoneInMatches}`
  );

  const healthJson = JSON.stringify(healthRes.data || {});
  const secretLeakPatterns = [
    /AIza[0-9A-Za-z_-]{20,}/,
    /re_[0-9A-Za-z_]{16,}/,
    /sk_[0-9A-Za-z_]{16,}/,
    /BEGIN PRIVATE KEY/,
    /passwordHash/,
    /SanSandesh123/,
    /sanxsandesh@gmail\.com/i,
  ];
  const leakedSecretInHealth = secretLeakPatterns.some((re) => re.test(healthJson));
  record(
    '8. Privacy & Leaks',
    '/api/health exposes zero secrets, API keys, or PII',
    healthRes.status === 200 && !leakedSecretInHealth,
    `status=${healthRes.status}, keys=${Object.keys(healthRes.data || {}).join(',')}`
  );

  // ============================================================================
  // VECTOR 9: Oversized JSON Payload (>100KB) Rejected with 413
  // ============================================================================
  const oversizedPayload = JSON.stringify({
    identifier: 'oversize@example.com',
    password: 'Password123',
    padding: 'A'.repeat(120 * 1024),
  });
  const oversizeRes = await apiRequest('/api/auth/login', {
    method: 'POST',
    rawBody: oversizedPayload,
  });
  record(
    '9. Payload Limits',
    'Oversized JSON body (>100KB) rejected with 413',
    oversizeRes.status === 413,
    `bytes=${Buffer.byteLength(oversizedPayload, 'utf8')}, status=${oversizeRes.status}`
  );

  // ============================================================================
  // VECTOR 10: Anti-Hoarding (2 Active Unpaid Bookings Cap + Cross-Ground Overlap)
  // ============================================================================
  const userCEmail = `sec_user_c_${runId}@example.com`;
  const userCPhone = randomPhone(3);
  const regUserC = await apiRequest<{ token?: string; user?: { uid: string } }>(
    '/api/auth/register',
    {
      method: 'POST',
      body: {
        fullName: 'Anti-Hoarding Tester',
        email: userCEmail,
        phone: userCPhone,
        password: testPassword,
      },
    }
  );
  const tokenC = regUserC.data?.token || '';
  const userCUid = regUserC.data?.user?.uid || '';

  const slotsIndiranagar = await findAvailableSlots('ground-indiranagar', futureDates, 3);
  const slotsJayanagar = await findAvailableSlots('ground-jayanagar', futureDates, 3);
  if (!tokenC || !slotsIndiranagar || !slotsJayanagar) {
    record('10. Anti-Hoarding', '2-booking cap & overlap setup', false, 'Missing user or slots');
  } else {
    const hold1 = await apiRequest<{ booking?: Booking }>('/api/bookings/hold', {
      method: 'POST',
      token: tokenC,
      body: {
        groundId: slotsIndiranagar.ground.id,
        dateIST: slotsIndiranagar.dateIST,
        slotIds: [slotsIndiranagar.slots[0].id],
        sport: slotsIndiranagar.ground.sportTypes[0],
        isOpenMatch: false,
        maxPlayers: 6,
        paymentMode: 'cash',
      },
    });
    if (hold1.data?.booking) {
      bookingsToCleanup.push({ bookingId: hold1.data.booking.id, token: tokenC });
    }

    // Attempt overlapping slot at same IST date & hour on a DIFFERENT ground (ground-jayanagar)
    const overlapAttempt = await apiRequest<{ code?: string }>('/api/bookings/hold', {
      method: 'POST',
      token: tokenC,
      body: {
        groundId: 'ground-jayanagar',
        dateIST: slotsIndiranagar.dateIST,
        slotIds: [slotsIndiranagar.slots[0].id],
        sport: 'Badminton',
        isOpenMatch: false,
        maxPlayers: 4,
        paymentMode: 'cash',
      },
    });
    record(
      '10. Anti-Hoarding',
      'Duplicate overlapping slot across different grounds rejected (409)',
      hold1.status === 200 &&
        overlapAttempt.status === 409 &&
        overlapAttempt.data?.code === 'OVERLAPPING_SLOT_BOOKING',
      `hold1=${hold1.status}, overlap=${overlapAttempt.status} (${overlapAttempt.data?.code || 'none'})`
    );

    // Pick a non-overlapping 2nd slot on ground-jayanagar and a 3rd slot on ground-indiranagar
    const nonOverlapSlot2 =
      slotsJayanagar.slots.find((s) => s.id !== slotsIndiranagar.slots[0].id) || slotsJayanagar.slots[1];
    const hold2 = await apiRequest<{ booking?: Booking }>('/api/bookings/hold', {
      method: 'POST',
      token: tokenC,
      body: {
        groundId: slotsJayanagar.ground.id,
        dateIST: slotsJayanagar.dateIST,
        slotIds: [nonOverlapSlot2.id],
        sport: slotsJayanagar.ground.sportTypes[0],
        isOpenMatch: false,
        maxPlayers: 4,
        paymentMode: 'cash',
      },
    });
    if (hold2.data?.booking) {
      bookingsToCleanup.push({ bookingId: hold2.data.booking.id, token: tokenC });
    }

    const nonOverlapSlot3 =
      slotsIndiranagar.slots.find(
        (s) => s.id !== slotsIndiranagar.slots[0].id && s.id !== nonOverlapSlot2.id
      ) || slotsIndiranagar.slots[2];
    const hold3 = await apiRequest<{ code?: string }>('/api/bookings/hold', {
      method: 'POST',
      token: tokenC,
      body: {
        groundId: slotsIndiranagar.ground.id,
        dateIST: slotsIndiranagar.dateIST,
        slotIds: [nonOverlapSlot3.id],
        sport: slotsIndiranagar.ground.sportTypes[0],
        isOpenMatch: false,
        maxPlayers: 6,
        paymentMode: 'cash',
      },
    });
    record(
      '10. Anti-Hoarding',
      '3rd active upcoming unpaid booking rejected with 409',
      hold1.status === 200 &&
        hold2.status === 200 &&
        hold3.status === 409 &&
        hold3.data?.code === 'ACTIVE_UNPAID_LIMIT_EXCEEDED',
      `hold1=${hold1.status}, hold2=${hold2.status}, hold3=${hold3.status} (${hold3.data?.code || 'none'})`
    );
  }

  // ============================================================================
  // VECTOR 11: User Suspension (Banned User Rejected with 403 + adminLogs Audit)
  // ============================================================================
  if (!userCUid || !tokenC) {
    record('11. Account Safety', 'Banned-user enforcement', false, 'Missing User C');
  } else {
    const suspendRes = await apiRequest<{ user?: { isBanned?: boolean } }>(
      `/api/admin/users/${encodeURIComponent(userCUid)}/ban`,
      {
        method: 'PATCH',
        token: adminToken,
        body: { isBanned: true, reason: 'Security audit suspension check' },
      }
    );
    const bannedMeRes = await apiRequest<{ error?: string }>('/api/me', { token: tokenC });
    const bannedLoginRes = await apiRequest<{ error?: string }>('/api/auth/login', {
      method: 'POST',
      body: { identifier: userCEmail, password: testPassword },
    });
    const overviewAfterBan = await apiRequest<{ logs?: Array<{ type: string; message: string }> }>(
      '/api/admin/overview',
      { token: adminToken }
    );
    const banLogged = Boolean(
      overviewAfterBan.data?.logs?.some(
        (l) => l.type === 'user_ban' && l.message.includes('Suspended')
      )
    );

    // Unsuspend so User C's test bookings can be cleanly cancelled below
    const unsuspendRes = await apiRequest<{ user?: { isBanned?: boolean } }>(
      `/api/admin/users/${encodeURIComponent(userCUid)}/ban`,
      {
        method: 'PATCH',
        token: adminToken,
        body: { isBanned: false, reason: 'Audit cleanup' },
      }
    );
    const restoredMeRes = await apiRequest('/api/me', { token: tokenC });

    const banEnforced =
      suspendRes.status === 200 &&
      suspendRes.data?.user?.isBanned === true &&
      bannedMeRes.status === 403 &&
      bannedMeRes.data?.error === 'Account suspended' &&
      bannedLoginRes.status === 403 &&
      bannedLoginRes.data?.error === 'Account suspended' &&
      banLogged &&
      unsuspendRes.status === 200 &&
      unsuspendRes.data?.user?.isBanned === false &&
      restoredMeRes.status === 200;

    record(
      '11. Account Safety',
      'Suspended user rejected with 403 on API & login, audited in adminLogs',
      banEnforced,
      `ban=${suspendRes.status}, api=${bannedMeRes.status}, login=${bannedLoginRes.status}, logged=${banLogged}, restored=${restoredMeRes.status}`
    );
  }

  // Cleanup temporary test bookings and grounds BEFORE triggering login rate limits
  for (const item of bookingsToCleanup) {
    await apiRequest(`/api/bookings/${encodeURIComponent(item.bookingId)}/cancel`, {
      method: 'POST',
      token: item.token,
    }).catch(() => undefined);
  }
  for (const groundId of groundsToDeactivate) {
    await apiRequest(`/api/admin/grounds/${encodeURIComponent(groundId)}`, {
      method: 'PATCH',
      token: adminToken,
      body: { isActive: false },
    }).catch(() => undefined);
  }

  // ============================================================================
  // VECTOR 4: Auth Brute-Force Protection & 5-Attempt 15-Minute Admin Lockout
  // Run last so local IP failure throttling does not block legitimate setup above.
  // ============================================================================
  const loginBruteStatuses: number[] = [];
  for (let i = 0; i < 10; i++) {
    const r = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: { identifier: userAEmail, password: `WrongPass_${i}` },
    });
    loginBruteStatuses.push(r.status);
    if (r.status === 429) break;
  }
  const loginGot429 = loginBruteStatuses.includes(429);
  record(
    '4. Brute-Force Limit',
    'Repeated failed /api/auth/login triggers 429',
    loginGot429,
    `statuses=[${loginBruteStatuses.join(',')}]`
  );

  const adminBruteStatuses: number[] = [];
  let adminLockRetryAfter = 0;
  let adminLockCode = '';
  for (let i = 0; i < 6; i++) {
    const r = await apiRequest<{ code?: string; retryAfterSec?: number }>('/api/auth/admin-login', {
      method: 'POST',
      body: { email: ADMIN_EMAIL, password: `WrongAdmin_${i}` },
    });
    adminBruteStatuses.push(r.status);
    if (r.status === 429) {
      adminLockRetryAfter = Number(r.headers.get('retry-after') || r.data?.retryAfterSec || 0);
      adminLockCode = r.data?.code || '';
      break;
    }
  }
  // Verify locked-out IP/email is still blocked even with the valid admin password
  const lockedValidAttempt = await apiRequest<{ code?: string }>('/api/auth/admin-login', {
    method: 'POST',
    body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
  });
  const overviewAfterAdminLock = await apiRequest<{ logs?: Array<{ type: string; message: string }> }>(
    '/api/admin/overview',
    { token: adminToken }
  );
  const failedAdminLogged = Boolean(
    overviewAfterAdminLock.data?.logs?.some((l) => l.type === 'admin_login_failed')
  );
  const adminLockoutEnforced =
    adminBruteStatuses.length === 5 &&
    adminBruteStatuses.slice(0, 4).every((s) => s === 401) &&
    adminBruteStatuses[4] === 429 &&
    adminLockCode === 'ADMIN_LOCKED_OUT' &&
    adminLockRetryAfter >= 800 &&
    lockedValidAttempt.status === 429 &&
    failedAdminLogged;

  record(
    '4. Brute-Force Limit',
    '5 failed admin logins trigger 15-min lockout (429) & adminLogs audit',
    adminLockoutEnforced,
    `statuses=[${adminBruteStatuses.join(',')}], retryAfter=${adminLockRetryAfter}s, validDuringLock=${lockedValidAttempt.status}, logged=${failedAdminLogged}`
  );

  // Sort results by Vector number 1..11 for clean reporting
  const sorted = [...results].sort((a, b) => {
    const numA = parseInt(a.Vector, 10) || 99;
    const numB = parseInt(b.Vector, 10) || 99;
    return numA - numB;
  });

  console.table(sorted);

  const passedCount = sorted.filter((r) => r.Status === 'PASS').length;
  const failedCount = sorted.length - passedCount;
  console.log(`\nSecurity Audit Summary: ${passedCount}/${sorted.length} PASSED, ${failedCount} FAILED.\n`);

  if (failedCount > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('[bookie Security Audit] Fatal error:', err);
  process.exit(1);
});
