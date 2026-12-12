import type {
  AdminCheckinInput,
  AdminLoginInput,
  AdminOverviewResponse,
  AuthResponse,
  Booking,
  ConditionPulseStatus,
  CreateGroundInput,
  CreateIssueInput,
  DetectedLocationInfo,
  ForgotPasswordRequestInput,
  ForgotPasswordRequestResponse,
  GoogleAuthSyncInput,
  Ground,
  GroundIssue,
  GroundSlot,
  GroundSlotsResponse,
  HealthResponse,
  HoldBookingInput,
  HoldBookingResponse,
  LoginInput,
  MaintenanceToggleInput,
  MeResponse,
  OpenMatchPublic,
  RegisterInput,
  ResetPasswordInput,
  SelectPlaceGroundInput,
  UpdateGroundInput,
  UpdateProfileInput,
  UserProfile,
  VerifyResetOtpInput,
  VerifyResetResponse,
} from '../../shared/contracts';

// Keep active auth session token strictly in JS memory
let activeSessionToken: string | null = null;

export function setAuthToken(token: string | null): void {
  activeSessionToken = token;
}

export function getAuthToken(): string | null {
  return activeSessionToken;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers || {});
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'bookie-spa');
  if (activeSessionToken) {
    headers.set('Authorization', `Bearer ${activeSessionToken}`);
  }

  const res = await fetch(path, {
    ...init,
    credentials: 'same-origin',
    headers,
  });
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    let code: string | undefined;
    try {
      const errData = (await res.json()) as { error?: string; code?: string };
      if (errData.error) message = errData.error;
      code = errData.code;
    } catch {
      // Non-JSON error body
    }
    if (res.status === 429 && code === 'GMP_QUOTA_EXCEEDED' && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    }
    throw new ApiError(res.status, message, code);
  }
  return (await res.json()) as T;
}

export const bookieApi = {
  getHealth: () => apiFetch<HealthResponse>('/api/health'),

  // Auth endpoints
  register: (input: RegisterInput) =>
    apiFetch<AuthResponse>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  login: (input: LoginInput) =>
    apiFetch<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  syncGoogleAuth: (input: GoogleAuthSyncInput) =>
    apiFetch<AuthResponse>('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  adminLogin: (input: AdminLoginInput) =>
    apiFetch<AuthResponse>('/api/auth/admin-login', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  logout: () =>
    apiFetch<{ ok: boolean; timestampIST: string }>('/api/auth/logout', {
      method: 'POST',
    }),

  requestPasswordReset: (input: ForgotPasswordRequestInput) =>
    apiFetch<ForgotPasswordRequestResponse>('/api/auth/forgot-password/request', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  verifyResetOtp: (input: VerifyResetOtpInput) =>
    apiFetch<VerifyResetResponse>('/api/auth/forgot-password/verify-otp', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  resetPassword: (input: ResetPasswordInput) =>
    apiFetch<{ ok: boolean; message: string; identifier: string }>(
      '/api/auth/forgot-password/reset',
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    ),

  getSession: () => apiFetch<{ authenticated: boolean; me: MeResponse | null }>('/api/auth/session'),

  getMe: () => apiFetch<MeResponse>('/api/me'),

  updateProfile: (input: UpdateProfileInput) =>
    apiFetch<{ user: UserProfile }>('/api/users/profile', {
      method: 'PUT',
      body: JSON.stringify(input),
    }),

  // Google Maps Places & Geolocation proxy endpoints
  reverseGeocode: (lat: number, lng: number) =>
    apiFetch<{ location: DetectedLocationInfo }>(
      `/api/places/reverse-geocode?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`
    ),

  getNearbyPlaces: (lat: number, lng: number, sport?: string) => {
    const params = new URLSearchParams({
      lat: String(lat),
      lng: String(lng),
    });
    if (sport && sport !== 'All') params.set('sport', sport);
    return apiFetch<{ grounds: Ground[] }>(`/api/places/nearby?${params.toString()}`);
  },

  searchPlaces: (query: string, lat?: number, lng?: number) => {
    const params = new URLSearchParams({ q: query });
    if (typeof lat === 'number' && typeof lng === 'number') {
      params.set('lat', String(lat));
      params.set('lng', String(lng));
    }
    return apiFetch<{ grounds: Ground[] }>(`/api/places/search?${params.toString()}`);
  },

  selectPlaceGround: (input: SelectPlaceGroundInput) =>
    apiFetch<{ ground: Ground }>('/api/grounds/select-place', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  listGrounds: (sport?: string, search?: string) => {
    const params = new URLSearchParams();
    if (sport && sport !== 'All') params.set('sport', sport);
    if (search?.trim()) params.set('search', search.trim());
    const qs = params.toString();
    return apiFetch<{ grounds: Ground[]; timestampIST: string }>(
      `/api/grounds${qs ? `?${qs}` : ''}`
    );
  },

  getGroundSlots: (groundId: string, dateIST: string) =>
    apiFetch<GroundSlotsResponse>(
      `/api/grounds/${encodeURIComponent(groundId)}/slots?dateIST=${encodeURIComponent(dateIST)}`
    ),

  postConditionPulse: (groundId: string, status: ConditionPulseStatus) =>
    apiFetch<{ ground: Ground }>(`/api/grounds/${encodeURIComponent(groundId)}/condition`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    }),

  holdBooking: (input: HoldBookingInput) =>
    apiFetch<HoldBookingResponse>('/api/bookings/hold', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  resendBookingEmail: (bookingId: string, recipientEmail?: string) =>
    apiFetch<{ emailSent: boolean; booking: Booking; message: string }>(
      `/api/bookings/${encodeURIComponent(bookingId)}/resend-email`,
      {
        method: 'POST',
        body: JSON.stringify(recipientEmail ? { recipientEmail } : {}),
      }
    ),

  getMyBookings: () => apiFetch<{ bookings: Booking[] }>('/api/bookings/mine'),

  cancelBooking: (bookingId: string) =>
    apiFetch<{ booking: Booking; notifiedWaitlistCount: number }>(
      `/api/bookings/${encodeURIComponent(bookingId)}/cancel`,
      { method: 'POST' }
    ),

  joinWaitlist: (groundId: string, slotId: string) =>
    apiFetch<{ position: number }>('/api/waitlists/join', {
      method: 'POST',
      body: JSON.stringify({ groundId, slotId }),
    }),

  listOpenMatches: (sport?: string) => {
    const qs = sport && sport !== 'All' ? `?sport=${encodeURIComponent(sport)}` : '';
    return apiFetch<{ openMatches: OpenMatchPublic[] }>(`/api/open-matches${qs}`);
  },

  joinOpenMatch: (bookingId: string) =>
    apiFetch<{ openMatch: OpenMatchPublic }>(
      `/api/open-matches/${encodeURIComponent(bookingId)}/join`,
      { method: 'POST' }
    ),

  reportIssue: (input: CreateIssueInput) =>
    apiFetch<{ issue: GroundIssue }>('/api/issues', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  getAdminOverview: () => apiFetch<AdminOverviewResponse>('/api/admin/overview'),

  createGround: (input: CreateGroundInput) =>
    apiFetch<{ ground: Ground }>('/api/admin/grounds', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  updateGround: (groundId: string, input: UpdateGroundInput) =>
    apiFetch<{ ground: Ground }>(`/api/admin/grounds/${encodeURIComponent(groundId)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),

  toggleSlotMaintenance: (input: MaintenanceToggleInput) =>
    apiFetch<{ slot: GroundSlot }>('/api/admin/slots/maintenance', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  verifyCheckin: (input: AdminCheckinInput) =>
    apiFetch<{ booking: Booking }>('/api/admin/checkin', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  setUserBanStatus: (uid: string, isBanned: boolean, reason?: string) =>
    apiFetch<{ user: UserProfile }>(`/api/admin/users/${encodeURIComponent(uid)}/ban`, {
      method: 'PATCH',
      body: JSON.stringify({ isBanned, ...(reason ? { reason } : {}) }),
    }),

  runDemoRaceTest: () =>
    apiFetch<{
      passed: boolean;
      concurrentUsers: number;
      winnerCount: number;
      conflictCount: number;
      otherErrors: number;
      p50Ms: number;
      p95Ms: number;
      totalMs: number;
      slotId: string;
      groundName: string;
    }>('/api/admin/demo-race-test', { method: 'POST' }),

  downloadSdgCsv: async () => {
    const res = await fetch('/api/admin/export/sdg-csv', {
      credentials: 'same-origin',
      headers: activeSessionToken ? { Authorization: `Bearer ${activeSessionToken}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, 'Failed to download SDG CSV report');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bookie-sdg3-sdg11-report.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
};

// Offline E-Ticket wallet cache (stores confirmed ticket snapshots only — zero auth tokens)
const OFFLINE_TICKETS_KEY = 'bookie_offline_tickets_v1';

export function saveOfflineTicket(booking: Booking): void {
  if (typeof window === 'undefined') return;
  try {
    const existing = getOfflineTickets();
    const filtered = existing.filter((b) => b.id !== booking.id);
    const next = [booking, ...filtered].slice(0, 20);
    window.localStorage.setItem(OFFLINE_TICKETS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota issues
  }
}

export function syncOfflineTickets(bookings: Booking[]): void {
  if (typeof window === 'undefined') return;
  try {
    const confirmed = bookings
      .filter((b) => b.status === 'confirmed' || b.status === 'checked_in')
      .slice(0, 20);
    window.localStorage.setItem(OFFLINE_TICKETS_KEY, JSON.stringify(confirmed));
  } catch {
    // Ignore
  }
}

export function getOfflineTickets(): Booking[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(OFFLINE_TICKETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Booking[]) : [];
  } catch {
    return [];
  }
}
