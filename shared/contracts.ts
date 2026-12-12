import { z } from 'zod';

export const SUPPORTED_LANGS = [
  'en',
  'hi',
  'kn',
  'ta',
  'te',
  'ml',
  'mr',
  'bn',
  'gu',
  'pa',
  'or',
  'as',
  'ur',
] as const;
export type SupportedLang = (typeof SUPPORTED_LANGS)[number];

export interface LanguageOption {
  code: SupportedLang;
  nativeLabel: string;
  englishName: string;
  region: string;
}

export const INDIAN_LANGUAGES: readonly LanguageOption[] = [
  { code: 'en', nativeLabel: 'English', englishName: 'English', region: 'Pan-India' },
  { code: 'hi', nativeLabel: 'हिन्दी', englishName: 'Hindi', region: 'North & Central India' },
  { code: 'kn', nativeLabel: 'ಕನ್ನಡ', englishName: 'Kannada', region: 'Karnataka' },
  { code: 'ta', nativeLabel: 'தமிழ்', englishName: 'Tamil', region: 'Tamil Nadu' },
  { code: 'te', nativeLabel: 'తెలుగు', englishName: 'Telugu', region: 'Andhra Pradesh & Telangana' },
  { code: 'ml', nativeLabel: 'മലയാളം', englishName: 'Malayalam', region: 'Kerala' },
  { code: 'mr', nativeLabel: 'मराठी', englishName: 'Marathi', region: 'Maharashtra' },
  { code: 'bn', nativeLabel: 'বাংলা', englishName: 'Bengali', region: 'West Bengal & Tripura' },
  { code: 'gu', nativeLabel: 'ગુજરાતી', englishName: 'Gujarati', region: 'Gujarat' },
  { code: 'pa', nativeLabel: 'ਪੰਜਾਬੀ', englishName: 'Punjabi', region: 'Punjab' },
  { code: 'or', nativeLabel: 'ଓଡ଼ିଆ', englishName: 'Odia', region: 'Odisha' },
  { code: 'as', nativeLabel: 'অসমীয়া', englishName: 'Assamese', region: 'Assam' },
  { code: 'ur', nativeLabel: 'اردو', englishName: 'Urdu', region: 'Pan-India' },
] as const;

export const SPORT_TYPES = [
  'Cricket',
  'Badminton',
  'Football',
  'Basketball',
  'Volleyball',
] as const;
export type SportType = (typeof SPORT_TYPES)[number];

export const CONDITION_PULSES = ['playable', 'muddy', 'lights_off'] as const;
export type ConditionPulseStatus = (typeof CONDITION_PULSES)[number];

export const SLOT_STATUSES = ['available', 'held', 'booked', 'maintenance'] as const;
export type SlotStatus = (typeof SLOT_STATUSES)[number];

export const SLOT_PRIORITIES = ['standard', 'under18_free', 'women_priority'] as const;
export type SlotPriority = (typeof SLOT_PRIORITIES)[number];

export const BOOKING_STATUSES = [
  'held',
  'confirmed',
  'cancelled',
  'checked_in',
  'refund_required',
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const PAYMENT_STATUSES = [
  'free',
  'cash_on_arrival',
  'pending',
  'paid',
  'sandbox_paid',
  'refund_required',
  'refunded',
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PAYMENT_MODES = ['cash', 'free'] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];

export const EMAIL_STATUSES = ['sent', 'preview_only', 'failed', 'pending'] as const;
export type EmailStatus = (typeof EMAIL_STATUSES)[number];

export const DAILY_FREE_HOURS_LIMIT = 2;
export const MAX_ACTIVE_UPCOMING_UNPAID_BOOKINGS = 2;
export const HOLD_DURATION_MS = 5 * 60 * 1000;
export const CANCEL_CUTOFF_MINUTES = 30;
export const SLOT_HOURS = Array.from({ length: 16 }, (_, i) => i + 6); // 06:00 to 21:00

export interface UserProfile {
  uid: string;
  email: string;
  emailVerified: boolean;
  fullName: string;
  phone: string;
  preferredLang: SupportedLang;
  isProfileComplete: boolean;
  role?: 'player' | 'admin';
  authProvider?: 'credentials' | 'google' | 'admin';
  tokenVersion?: number;
  isBanned?: boolean;
  noShowCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface ConditionPulse {
  status: ConditionPulseStatus;
  updatedByUid: string;
  updatedByName: string;
  updatedAt: string;
}

export interface Ground {
  id: string;
  name: string;
  nameMap: Partial<Record<SupportedLang, string>>;
  city: string;
  area: string;
  address: string;
  distanceKm: number;
  coordinates: {
    lat: number;
    lng: number;
  };
  sportTypes: SportType[];
  pricePerHour: number;
  isFreeCommunity: boolean;
  amenities: string[];
  imageUrl: string;
  rating: number;
  userRatingCount?: number;
  placeId?: string;
  googleMapsUri?: string;
  source?: 'community' | 'google_places';
  isActive: boolean;
  latestConditionPulse: ConditionPulse;
  createdAt: string;
}

export interface GroundSlot {
  id: string; // YYYY-MM-DD_HHMM
  groundId: string;
  dateIST: string; // YYYY-MM-DD
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  hour: number;
  period: 'morning' | 'afternoon' | 'evening';
  status: SlotStatus;
  priority: SlotPriority;
  heldByUid: string | null;
  heldUntil: number | null; // epoch ms
  bookingId: string | null;
  waitlistCount: number;
}

export interface JoinedPlayer {
  uid: string;
  displayName: string;
}

export interface Booking {
  id: string;
  uid: string;
  userName: string;
  userEmail: string;
  userPhone: string;
  groundId: string;
  groundName: string;
  groundArea: string;
  groundCoordinates: { lat: number; lng: number };
  sport: SportType;
  dateIST: string;
  slotIds: string[];
  startTime: string;
  endTime: string;
  hours: number;
  amountInPaise: number;
  amountInRupees: number;
  costPerPlayer: number;
  isOpenMatch: boolean;
  maxPlayers: number;
  joinedPlayers: JoinedPlayer[];
  status: BookingStatus;
  paymentMode?: PaymentMode;
  paymentStatus: PaymentStatus;
  gatewayOrderId: string | null;
  gatewayPaymentId: string | null;
  checkinPin: string | null;
  qrPayload: string | null;
  checkedInAt: string | null;
  emailStatus: EmailStatus;
  emailSentAt: string | null;
  emailHtmlPreview: string | null;
  holdExpiresAt: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface OpenMatchPublic {
  bookingId: string;
  groundId: string;
  groundName: string;
  groundArea: string;
  sport: SportType;
  dateIST: string;
  startTime: string;
  endTime: string;
  hostFirstName: string;
  maxPlayers: number;
  currentPlayers: number;
  spotsLeft: number;
  costPerPlayer: number;
  isFreeCommunity: boolean;
  status: 'open' | 'full';
  hasJoined?: boolean;
}

export interface GroundIssue {
  id: string;
  uid: string;
  reporterName: string;
  groundId: string;
  groundName: string;
  category: 'lighting' | 'surface' | 'water' | 'safety' | 'other';
  description: string;
  status: 'open' | 'resolved';
  createdAt: string;
}

export interface PaymentRecord {
  gatewayPaymentId: string;
  bookingId: string;
  uid: string;
  amountInPaise: number;
  currency: string;
  status: 'captured' | 'authorized' | 'sandbox_paid' | 'cash_on_arrival' | 'refund_required';
  method: string;
  verifiedAt: string;
}

export interface AdminLog {
  id: string;
  type:
    | 'refund_required'
    | 'maintenance'
    | 'checkin'
    | 'ground_update'
    | 'waitlist_notify'
    | 'user_ban'
    | 'admin_login_failed';
  bookingId?: string;
  actorUid: string;
  message: string;
  createdAt: string;
}

export interface WeatherForecast {
  dateIST: string;
  rainProbabilityMax: number;
  hourlyRainProbability: Record<string, number>;
  summary: string;
  source: 'open-meteo' | 'fallback';
  fetchedAt: string;
}

export interface CacheStats {
  size: number;
  maxSize: number;
  hits: number;
  misses: number;
  hitRate: number;
}

export interface HealthResponse {
  status: 'ok';
  mode: 'firebase' | 'demo';
  firestoreConnected: boolean;
  googleSignInEnabled: boolean;
  mailMode: 'resend' | 'smtp' | 'preview';
  placesEnabled: boolean;
  persistentSecretsConfigured: boolean;
  razorpayMode: 'live' | 'sandbox';
  cacheStats: CacheStats;
  timestampIST: string;
}

export interface AuthResponse {
  token: string;
  user: UserProfile;
  isAdmin: boolean;
}

export interface MeResponse {
  user: UserProfile;
  isAdmin: boolean;
  dailyFreeHoursUsed: number;
  dailyFreeHoursLimit: number;
  mode: 'firebase' | 'demo';
  razorpayMode: 'live' | 'sandbox';
  razorpayKeyId: string | null;
}

export interface GroundSlotsResponse {
  ground: Ground;
  dateIST: string;
  slots: GroundSlot[];
  weather: WeatherForecast;
}

export interface HoldBookingResponse {
  booking: Booking;
  emailSent: boolean;
  confirmationCode: string;
  razorpayOrder: {
    id: string;
    amount: number;
    currency: string;
    keyId: string | null;
    sandbox: boolean;
  } | null;
}

export interface SdgMetrics {
  totalBookings: number;
  confirmedHours: number;
  activeYouthCount: number;
  freeCommunityHours: number;
  womenPriorityBookings: number;
  under18Bookings: number;
  openMatchesHosted: number;
  estimatedCaloriesBurned: number;
  activeVenues: number;
}

export interface BusyHourBucket {
  hour: number;
  label: string;
  count: number;
}

export type UserSessionStatus = 'logged_in' | 'logged_out';

export interface UserAuthSession {
  uid: string;
  fullName: string;
  email: string;
  phone: string;
  authProvider: 'credentials' | 'google' | 'admin';
  isAdmin: boolean;
  isBanned?: boolean;
  noShowCount?: number;
  sessionStatus: UserSessionStatus;
  lastLoginAt: string | null;
  lastLogoutAt: string | null;
  lastSeenAt: string | null;
  loginCount: number;
}

export type AuthActivityAction = 'register' | 'login' | 'logout' | 'admin_login';

export interface AuthActivityEvent {
  id: string;
  uid: string;
  fullName: string;
  email: string;
  phone: string;
  authProvider: 'credentials' | 'google' | 'admin';
  action: AuthActivityAction;
  timestampIST: string;
}

export interface AdminOverviewResponse {
  customers: UserProfile[];
  userSessions: UserAuthSession[];
  loginEvents: AuthActivityEvent[];
  bookings: Booking[];
  payments: PaymentRecord[];
  refundAlerts: Booking[];
  issues: GroundIssue[];
  grounds: Ground[];
  busyHourHeatmap: BusyHourBucket[];
  sdgMetrics: SdgMetrics;
  logs: AdminLog[];
  mode: 'firebase' | 'demo';
  timestampIST: string;
}

export interface DetectedLocationInfo {
  lat: number;
  lng: number;
  city: string;
  area: string;
  formattedAddress: string;
}

// ============================================================================
// ZOD VALIDATION SCHEMAS (Shared between client and server)
// ============================================================================

export function normalizeIndianPhone(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return digits.length > 10 ? digits.slice(-10) : digits;
}

export const IndianPhoneSchema = z
  .string()
  .trim()
  .transform((v) => normalizeIndianPhone(v))
  .refine((v) => /^[6-9]\d{9}$/.test(v), 'Enter a valid 10-digit Indian mobile number starting with 6-9');

export const DateISTSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD in IST');

export const RegisterSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Full name must be at least 2 characters').max(80),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .refine((v) => v === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Enter a valid email address')
      .optional()
      .default(''),
    phone: z
      .string()
      .trim()
      .transform((v) => normalizeIndianPhone(v))
      .refine((v) => v === '' || /^[6-9]\d{9}$/.test(v), 'Enter a valid 10-digit Indian phone number')
      .optional()
      .default(''),
    password: z.string().min(6, 'Password must be at least 6 characters').max(128),
    turnstileToken: z.string().trim().max(4096).optional(),
  })
  .refine(
    (v) => Boolean(v.email) || Boolean(v.phone),
    'Please provide either an email address or a 10-digit phone number.'
  );
export type RegisterInput = z.infer<typeof RegisterSchema>;

export const LoginSchema = z.object({
  identifier: z
    .string()
    .trim()
    .min(3, 'Enter your registered email address or 10-digit phone number')
    .max(120),
  password: z.string().min(6, 'Password must be at least 6 characters').max(128),
});
export type LoginInput = z.infer<typeof LoginSchema>;

export const AdminLoginSchema = z.object({
  email: z.string().trim().email('Enter a valid admin email address'),
  password: z.string().min(6, 'Enter your admin password').max(128),
});
export type AdminLoginInput = z.infer<typeof AdminLoginSchema>;

export const GoogleAuthSyncSchema = z.object({
  uid: z.string().trim().min(3).max(128),
  email: z.string().trim().email('Valid Google email required'),
  fullName: z.string().trim().min(1).max(100),
  idToken: z.string().trim().min(20).max(8192).optional(),
});
export type GoogleAuthSyncInput = z.infer<typeof GoogleAuthSyncSchema>;

export const PASSWORD_RESET_CHANNELS = ['phone', 'email'] as const;
export type PasswordResetChannel = (typeof PASSWORD_RESET_CHANNELS)[number];

export const ForgotPasswordRequestSchema = z
  .object({
    channel: z.enum(PASSWORD_RESET_CHANNELS),
    identifier: z.string().trim().min(3, 'Enter your registered phone number or email address').max(120),
  })
  .superRefine((val, ctx) => {
    if (val.channel === 'phone') {
      const digits = normalizeIndianPhone(val.identifier);
      if (!/^[6-9]\d{9}$/.test(digits)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Enter a valid 10-digit Indian mobile number starting with 6-9',
          path: ['identifier'],
        });
      }
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val.identifier.toLowerCase())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Enter a valid email address',
        path: ['identifier'],
      });
    }
  });
export type ForgotPasswordRequestInput = z.infer<typeof ForgotPasswordRequestSchema>;

export const VerifyResetOtpSchema = z.object({
  challengeId: z.string().trim().min(8).max(100),
  otp: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit verification code'),
});
export type VerifyResetOtpInput = z.infer<typeof VerifyResetOtpSchema>;

export const ResetPasswordSchema = z
  .object({
    resetToken: z.string().trim().min(16, 'Invalid or expired password reset session').max(1024),
    newPassword: z.string().min(6, 'New password must be at least 6 characters').max(128),
    confirmPassword: z.string().min(6, 'Please confirm your new password').max(128),
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    message: 'New password and confirm password do not match',
    path: ['confirmPassword'],
  });
export type ResetPasswordInput = z.infer<typeof ResetPasswordSchema>;

export const ResendBookingEmailSchema = z.object({
  recipientEmail: z.string().trim().email('Enter a valid email address').optional(),
});
export type ResendBookingEmailInput = z.infer<typeof ResendBookingEmailSchema>;

export interface ForgotPasswordRequestResponse {
  challengeId: string;
  channel: PasswordResetChannel;
  maskedDestination: string;
  deliveryMode: 'sms_gateway' | 'resend' | 'smtp' | 'preview';
  expiresInSeconds: number;
  message: string;
  /** True only in non-production demo preview mode when no external SMS/SMTP provider is configured */
  isDemoPreview?: boolean;
  /** Non-production demo preview OTP only — strictly omitted whenever NODE_ENV === 'production' */
  previewOtp?: string;
  /** Non-production demo preview WebOTP SMS body — strictly omitted whenever NODE_ENV === 'production' */
  previewSmsBody?: string;
}

export interface VerifyResetResponse {
  resetToken: string;
  accountLabel: string;
  expiresInSeconds: number;
}

export const SelectPlaceGroundSchema = z.object({
  placeId: z.string().trim().min(3).max(200),
  name: z.string().trim().min(2).max(160),
  city: z.string().trim().min(1).max(80).default('India'),
  area: z.string().trim().min(1).max(120),
  address: z.string().trim().min(2).max(300),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  distanceKm: z.number().min(0).max(5000).default(1.0),
  sportTypes: z.array(z.enum(SPORT_TYPES)).min(1).default(['Cricket', 'Football']),
  pricePerHour: z.number().int().min(0).max(25000).default(300),
  amenities: z.array(z.string().trim().min(1).max(60)).default(['Drinking Water', 'Parking', 'Floodlights']),
  imageUrl: z.string().trim().max(1000).optional(),
  rating: z.number().min(0).max(5).default(4.5),
  userRatingCount: z.number().int().min(0).optional(),
  googleMapsUri: z.string().trim().max(600).optional(),
});
export type SelectPlaceGroundInput = z.infer<typeof SelectPlaceGroundSchema>;

export const UpdateProfileSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name must be at least 2 characters').max(80),
  phone: IndianPhoneSchema,
  preferredLang: z.enum(SUPPORTED_LANGS),
});
export type UpdateProfileInput = z.infer<typeof UpdateProfileSchema>;

export const ConditionPulseSchema = z.object({
  status: z.enum(CONDITION_PULSES),
});
export type ConditionPulseInput = z.infer<typeof ConditionPulseSchema>;

export const HoldBookingSchema = z.object({
  groundId: z.string().trim().min(1),
  dateIST: DateISTSchema,
  slotIds: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}_\d{4}$/)).min(1).max(3),
  sport: z.enum(SPORT_TYPES),
  isOpenMatch: z.boolean().default(false),
  maxPlayers: z.number().int().min(2).max(22).default(6),
  paymentMode: z.enum(PAYMENT_MODES).default('cash'),
  turnstileToken: z.string().trim().max(4096).optional(),
});
export type HoldBookingInput = z.infer<typeof HoldBookingSchema>;

export const VerifyPaymentSchema = z.object({
  bookingId: z.string().trim().min(1),
  razorpayOrderId: z.string().trim().min(1),
  razorpayPaymentId: z.string().trim().min(1),
  razorpaySignature: z.string().trim().min(16),
});
export type VerifyPaymentInput = z.infer<typeof VerifyPaymentSchema>;

export const SandboxConfirmSchema = z.object({
  bookingId: z.string().trim().min(1),
});
export type SandboxConfirmInput = z.infer<typeof SandboxConfirmSchema>;

export const WaitlistJoinSchema = z.object({
  groundId: z.string().trim().min(1),
  slotId: z.string().regex(/^\d{4}-\d{2}-\d{2}_\d{4}$/),
});
export type WaitlistJoinInput = z.infer<typeof WaitlistJoinSchema>;

export const CreateIssueSchema = z.object({
  groundId: z.string().trim().min(1),
  category: z.enum(['lighting', 'surface', 'water', 'safety', 'other']),
  description: z.string().trim().min(10, 'Please describe the issue in at least 10 characters').max(500),
});
export type CreateIssueInput = z.infer<typeof CreateIssueSchema>;

export const CreateGroundSchema = z.object({
  name: z.string().trim().min(3).max(100),
  nameKn: z.string().trim().max(100).optional(),
  nameHi: z.string().trim().max(100).optional(),
  city: z.string().trim().min(2).max(50).default('Bengaluru'),
  area: z.string().trim().min(2).max(80),
  address: z.string().trim().min(5).max(200),
  distanceKm: z.number().min(0.1).max(100).default(2.5),
  lat: z.number().min(-90).max(90).default(12.9716),
  lng: z.number().min(-180).max(180).default(77.5946),
  sportTypes: z.array(z.enum(SPORT_TYPES)).min(1),
  pricePerHour: z.number().int().min(0).max(20000),
  amenities: z.array(z.string().trim().min(1).max(40)).min(1).max(10),
  imageUrl: z.string().trim().min(1).max(500).optional(),
});
export type CreateGroundInput = z.infer<typeof CreateGroundSchema>;

export const UpdateGroundSchema = CreateGroundSchema.partial().extend({
  isActive: z.boolean().optional(),
});
export type UpdateGroundInput = z.infer<typeof UpdateGroundSchema>;

export const MaintenanceToggleSchema = z.object({
  groundId: z.string().trim().min(1),
  slotId: z.string().regex(/^\d{4}-\d{2}-\d{2}_\d{4}$/),
  maintenance: z.boolean(),
  reason: z.string().trim().max(200).optional(),
});
export type MaintenanceToggleInput = z.infer<typeof MaintenanceToggleSchema>;

export const AdminCheckinSchema = z
  .object({
    qrPayload: z.string().trim().min(10).optional(),
    bookingId: z.string().trim().min(1).optional(),
    checkinPin: z.string().regex(/^\d{4}$/, 'PIN must be 4 digits').optional(),
  })
  .refine(
    (v) => Boolean(v.qrPayload) || (Boolean(v.bookingId) && Boolean(v.checkinPin)),
    'Provide either a QR payload or both Booking ID and 4-digit PIN'
  );
export type AdminCheckinInput = z.infer<typeof AdminCheckinSchema>;

export const UserBanToggleSchema = z.object({
  isBanned: z.boolean(),
  reason: z.string().trim().max(200).optional(),
});
export type UserBanToggleInput = z.infer<typeof UserBanToggleSchema>;

// ============================================================================
// PURE IST TIME, PRICING, GEO & DOMAIN HELPERS (Zero I/O, fully unit-testable)
// ============================================================================

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function getISTParts(nowMs: number = Date.now()): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  dateIST: string;
  timestampIST: string;
} {
  const shifted = new Date(nowMs + IST_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  const hour = shifted.getUTCHours();
  const minute = shifted.getUTCMinutes();
  const second = shifted.getUTCSeconds();
  const pad = (n: number) => String(n).padStart(2, '0');
  const dateIST = `${year}-${pad(month)}-${pad(day)}`;
  const timestampIST = `${dateIST}T${pad(hour)}:${pad(minute)}:${pad(second)}+05:30`;
  return { year, month, day, hour, minute, second, dateIST, timestampIST };
}

export function getTodayIST(nowMs: number = Date.now()): string {
  return getISTParts(nowMs).dateIST;
}

export function getRollingISTDates(days: number = 7, nowMs: number = Date.now()): string[] {
  const result: string[] = [];
  for (let i = 0; i < days; i++) {
    const dayMs = nowMs + i * 24 * 60 * 60 * 1000;
    result.push(getISTParts(dayMs).dateIST);
  }
  return result;
}

export function formatSlotId(dateIST: string, hour: number): string {
  return `${dateIST}_${String(hour).padStart(2, '0')}00`;
}

export function formatHourLabel(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

export function getSlotPeriod(hour: number): 'morning' | 'afternoon' | 'evening' {
  if (hour < 12) return 'morning';
  if (hour < 17) return 'afternoon';
  return 'evening';
}

export function getSlotStartEpochMs(dateIST: string, startTime: string): number {
  const [y, m, d] = dateIST.split('-').map(Number);
  const [hh, mm] = startTime.split(':').map(Number);
  const utcAsIfIST = Date.UTC(y, m - 1, d, hh, mm || 0, 0, 0);
  return utcAsIfIST - IST_OFFSET_MS;
}

export function isSlotInPastIST(
  dateIST: string,
  startTime: string,
  nowMs: number = Date.now()
): boolean {
  return getSlotStartEpochMs(dateIST, startTime) <= nowMs;
}

export function minutesUntilSlotStartIST(
  dateIST: string,
  startTime: string,
  nowMs: number = Date.now()
): number {
  return (getSlotStartEpochMs(dateIST, startTime) - nowMs) / 60000;
}

export function computeBookingPricing(
  pricePerHour: number,
  slotCount: number,
  maxPlayers: number
): {
  amountInRupees: number;
  amountInPaise: number;
  costPerPlayer: number;
} {
  const safePrice = Math.max(0, Math.round(pricePerHour));
  const safeSlots = Math.max(1, Math.round(slotCount));
  const safePlayers = Math.max(1, Math.round(maxPlayers));
  const amountInRupees = safePrice * safeSlots;
  const amountInPaise = amountInRupees * 100;
  const costPerPlayer = amountInRupees === 0 ? 0 : Math.ceil(amountInRupees / safePlayers);
  return { amountInRupees, amountInPaise, costPerPlayer };
}

export function canCancelBooking(
  booking: Pick<Booking, 'status' | 'dateIST' | 'startTime'>,
  nowMs: number = Date.now()
): { allowed: boolean; reason?: string } {
  if (booking.status === 'checked_in') {
    return { allowed: false, reason: 'Checked-in bookings cannot be cancelled.' };
  }
  if (booking.status === 'cancelled') {
    return { allowed: false, reason: 'Booking is already cancelled.' };
  }
  const minsLeft = minutesUntilSlotStartIST(booking.dateIST, booking.startTime, nowMs);
  if (minsLeft < CANCEL_CUTOFF_MINUTES) {
    return {
      allowed: false,
      reason: `Self-cancellation closes ${CANCEL_CUTOFF_MINUTES} minutes before slot start.`,
    };
  }
  return { allowed: true };
}

export function isUpcomingBooking(
  booking: Pick<Booking, 'status' | 'dateIST' | 'startTime' | 'endTime'>,
  nowMs: number = Date.now()
): boolean {
  if (booking.status !== 'held' && booking.status !== 'confirmed') {
    return false;
  }
  const endRef = booking.endTime || booking.startTime;
  return getSlotStartEpochMs(booking.dateIST, endRef) > nowMs;
}

export function isUnpaidUpcomingBooking(
  booking: Pick<Booking, 'status' | 'paymentStatus' | 'dateIST' | 'startTime' | 'endTime'>,
  nowMs: number = Date.now()
): boolean {
  if (!isUpcomingBooking(booking, nowMs)) {
    return false;
  }
  return (
    booking.paymentStatus === 'cash_on_arrival' ||
    booking.paymentStatus === 'pending' ||
    booking.paymentStatus === 'free'
  );
}

export function findOverlappingBooking(
  existingBookings: ReadonlyArray<
    Pick<Booking, 'id' | 'groundId' | 'groundName' | 'status' | 'dateIST' | 'slotIds' | 'startTime' | 'endTime'>
  >,
  candidateDateIST: string,
  candidateSlotIds: ReadonlyArray<string>,
  nowMs: number = Date.now()
): Pick<Booking, 'id' | 'groundId' | 'groundName' | 'status' | 'dateIST' | 'slotIds' | 'startTime' | 'endTime'> | null {
  const candidateSet = new Set(candidateSlotIds);
  for (const b of existingBookings) {
    if (b.status === 'cancelled') continue;
    if (b.dateIST !== candidateDateIST) continue;
    if (b.status !== 'checked_in' && !isUpcomingBooking(b, nowMs)) continue;
    if (b.slotIds.some((slotId) => candidateSet.has(slotId))) {
      return b;
    }
  }
  return null;
}

export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

export function localizeGroundName(
  ground: Pick<Ground, 'name' | 'nameMap'>,
  lang: SupportedLang
): string {
  return ground.nameMap?.[lang] || ground.nameMap?.en || ground.name;
}

export function getFirstName(fullName: string): string {
  const clean = (fullName || 'Player').trim();
  return clean.split(/\s+/)[0] || 'Player';
}

export function buildGoogleMapsUrl(lat: number, lng: number, placeId?: string): string {
  if (placeId) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lat},${lng}`)}&query_place_id=${encodeURIComponent(placeId)}`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lat},${lng}`)}`;
}
