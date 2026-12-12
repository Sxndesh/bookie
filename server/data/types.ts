import {
  getFirstName,
  type AdminLog,
  type AdminOverviewResponse,
  type Booking,
  type BusyHourBucket,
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
  type RegisterInput,
  type SdgMetrics,
  type SelectPlaceGroundInput,
  type UpdateGroundInput,
  type UpdateProfileInput,
  type UserProfile,
} from '../../shared/contracts';

export class HttpError extends Error {
  status: number;
  code: string;
  constructor(status: number, message: string, code: string = 'ERROR') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface AuthUserContext {
  uid: string;
  email: string;
  phone?: string;
  emailVerified: boolean;
  displayName?: string;
  isAdmin: boolean;
}

export interface CancelBookingResult {
  booking: Booking;
  waitlistEmails: string[];
}

export interface OrderFactoryResult {
  id: string;
  amount: number;
  currency: string;
  keyId: string | null;
  sandbox: boolean;
}

export interface CredentialAuthResult {
  user: UserProfile;
  isAdmin: boolean;
}

export interface RecoveryAccountMatch {
  uid: string;
  email: string;
  phone: string;
  fullName: string;
}

export interface BookieRepository {
  ensureSeedDataAndRollingSlots(targetDateIST?: string): Promise<void>;
  checkConnection(): Promise<boolean>;

  // Credential, Google & Admin Auth persisted in DB
  registerWithCredentials(input: RegisterInput): Promise<CredentialAuthResult>;
  loginWithCredentials(identifier: string, password: string): Promise<CredentialAuthResult>;
  loginAdminWithCredentials(email: string, password: string): Promise<CredentialAuthResult>;
  syncGoogleUser(input: GoogleAuthSyncInput): Promise<CredentialAuthResult>;
  findAccountByRecoveryChannel(
    channel: 'phone' | 'email',
    identifier: string
  ): Promise<RecoveryAccountMatch | null>;
  resetAccountPassword(uid: string, newPassword: string): Promise<UserProfile>;
  recordUserLogout(authUser: AuthUserContext): Promise<void>;
  touchUserPresence(authUser: AuthUserContext): Promise<void>;

  getOrCreateUser(authUser: AuthUserContext): Promise<UserProfile>;
  updateUserProfile(authUser: AuthUserContext, input: UpdateProfileInput): Promise<UserProfile>;
  isUserBanned(uid: string): Promise<boolean>;
  setUserBanStatus(
    actor: AuthUserContext,
    targetUid: string,
    isBanned: boolean,
    reason?: string
  ): Promise<UserProfile>;
  recordAdminLog(entry: Omit<AdminLog, 'id' | 'createdAt'>): Promise<AdminLog>;
  getDailyFreeHoursUsed(uid: string, dateIST: string): Promise<number>;

  listGrounds(filters: {
    sport?: string;
    search?: string;
    includeInactive?: boolean;
  }): Promise<Ground[]>;
  getGroundById(groundId: string): Promise<Ground | null>;
  upsertExternalGround(input: SelectPlaceGroundInput): Promise<Ground>;
  getGroundSlots(groundId: string, dateIST: string): Promise<{ ground: Ground; slots: GroundSlot[] }>;
  updateGroundCondition(
    groundId: string,
    status: ConditionPulseStatus,
    actor: AuthUserContext
  ): Promise<Ground>;

  holdBooking(
    authUser: AuthUserContext,
    input: HoldBookingInput,
    orderFactory: (amountInPaise: number, bookingId: string) => Promise<OrderFactoryResult>
  ): Promise<{ booking: Booking; razorpayOrder: OrderFactoryResult | null }>;

  finalizeConfirmedPayment(params: {
    bookingId: string;
    gatewayPaymentId: string;
    gatewayOrderId: string;
    amountInPaise: number;
    method: string;
    paymentStatus: 'paid' | 'sandbox_paid' | 'cash_on_arrival';
  }): Promise<Booking>;

  claimEmailSend(bookingId: string): Promise<boolean>;
  saveEmailResult(
    bookingId: string,
    emailStatus: EmailStatus,
    emailHtmlPreview: string
  ): Promise<Booking | null>;
  markBookingEmailSent(bookingId: string, uid: string): Promise<Booking | null>;

  getBookingById(bookingId: string): Promise<Booking | null>;
  listUserBookings(uid: string): Promise<Booking[]>;
  cancelBooking(authUser: AuthUserContext, bookingId: string): Promise<CancelBookingResult>;

  joinWaitlist(authUser: AuthUserContext, groundId: string, slotId: string): Promise<{ position: number }>;

  listOpenMatches(viewerUid?: string, sport?: string): Promise<OpenMatchPublic[]>;
  joinOpenMatch(authUser: AuthUserContext, bookingId: string): Promise<OpenMatchPublic>;

  createIssue(authUser: AuthUserContext, input: CreateIssueInput): Promise<GroundIssue>;

  getAdminOverview(): Promise<AdminOverviewResponse>;
  createGround(actor: AuthUserContext, input: CreateGroundInput): Promise<Ground>;
  updateGround(actor: AuthUserContext, groundId: string, input: UpdateGroundInput): Promise<Ground>;
  toggleSlotMaintenance(
    actor: AuthUserContext,
    groundId: string,
    slotId: string,
    maintenance: boolean,
    reason?: string
  ): Promise<GroundSlot>;
  verifyAdminCheckin(
    actor: AuthUserContext,
    input: { qrPayload?: string; bookingId?: string; checkinPin?: string }
  ): Promise<Booking>;
}

export function buildOpenMatchProjection(
  booking: Booking,
  isFreeCommunity: boolean,
  viewerUid?: string
): OpenMatchPublic {
  const currentPlayers = booking.joinedPlayers.length;
  const spotsLeft = Math.max(0, booking.maxPlayers - currentPlayers);
  return {
    bookingId: booking.id,
    groundId: booking.groundId,
    groundName: booking.groundName,
    groundArea: booking.groundArea,
    sport: booking.sport,
    dateIST: booking.dateIST,
    startTime: booking.startTime,
    endTime: booking.endTime,
    hostFirstName: getFirstName(booking.userName),
    maxPlayers: booking.maxPlayers,
    currentPlayers,
    spotsLeft,
    costPerPlayer: booking.costPerPlayer,
    isFreeCommunity,
    status: spotsLeft > 0 ? 'open' : 'full',
    hasJoined: viewerUid ? booking.joinedPlayers.some((p) => p.uid === viewerUid) : false,
  };
}

export function computeSdgAndHeatmap(
  bookings: Booking[],
  grounds: Ground[],
  users: UserProfile[],
  slotsLookup: Map<string, GroundSlot>
): { sdgMetrics: SdgMetrics; busyHourHeatmap: BusyHourBucket[] } {
  const activeBookings = bookings.filter(
    (b) => b.status === 'confirmed' || b.status === 'checked_in'
  );
  const groundFreeMap = new Map(grounds.map((g) => [g.id, g.isFreeCommunity]));

  let confirmedHours = 0;
  let freeCommunityHours = 0;
  let womenPriorityBookings = 0;
  let under18Bookings = 0;
  let openMatchesHosted = 0;
  const youthSet = new Set<string>();
  const hourCounts = new Map<number, number>();
  for (let h = 6; h <= 21; h++) hourCounts.set(h, 0);

  for (const b of activeBookings) {
    confirmedHours += b.hours;
    youthSet.add(b.uid);
    for (const p of b.joinedPlayers) youthSet.add(p.uid);
    if (groundFreeMap.get(b.groundId) || b.amountInRupees === 0) {
      freeCommunityHours += b.hours;
    }
    if (b.isOpenMatch) openMatchesHosted += 1;

    let countedWomen = false;
    let countedU18 = false;
    for (const slotId of b.slotIds) {
      const hour = Number(slotId.slice(-4, -2));
      if (hourCounts.has(hour)) {
        hourCounts.set(hour, (hourCounts.get(hour) || 0) + 1);
      }
      const slot = slotsLookup.get(`${b.groundId}::${slotId}`);
      if (slot?.priority === 'women_priority' && !countedWomen) {
        womenPriorityBookings += 1;
        countedWomen = true;
      }
      if (slot?.priority === 'under18_free' && !countedU18) {
        under18Bookings += 1;
        countedU18 = true;
      }
    }
  }

  const busyHourHeatmap: BusyHourBucket[] = [];
  for (let h = 6; h <= 21; h++) {
    busyHourHeatmap.push({
      hour: h,
      label: `${String(h).padStart(2, '0')}:00`,
      count: hourCounts.get(h) || 0,
    });
  }

  const sdgMetrics: SdgMetrics = {
    totalBookings: activeBookings.length,
    confirmedHours,
    activeYouthCount: Math.max(youthSet.size, users.length),
    freeCommunityHours,
    womenPriorityBookings,
    under18Bookings,
    openMatchesHosted,
    estimatedCaloriesBurned: confirmedHours * 450 * 4,
    activeVenues: grounds.filter((g) => g.isActive).length,
  };

  return { sdgMetrics, busyHourHeatmap };
}
