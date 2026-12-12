import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  Ban,
  BarChart3,
  CheckCircle2,
  Download,
  LogIn,
  LogOut,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  ShieldCheck,
  UserCheck,
  UserPlus,
  Users,
  Wrench,
  Zap,
} from 'lucide-react';
import {
  getRollingISTDates,
  SPORT_TYPES,
  type AuthActivityAction,
  type Booking,
  type SportType,
} from '../../shared/contracts';
import { bookieApi } from '../lib/api';

interface AdminDashboardProps {
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}

type AdminSection = 'overview' | 'users' | 'bookings' | 'grounds' | 'checkin';

function formatISTDateTime(ts: string | null | undefined): string {
  if (!ts) return '—';
  // Format "YYYY-MM-DDTHH:MM:SS+05:30" -> "YYYY-MM-DD · HH:MM:SS IST"
  const clean = ts.replace('+05:30', '').replace('T', ' · ');
  return `${clean} IST`;
}

function formatProviderLabel(provider: 'credentials' | 'google' | 'admin'): string {
  if (provider === 'google') return 'Gmail';
  if (provider === 'admin') return 'Admin';
  return 'Phone / Email';
}

function formatAuthAction(action: AuthActivityAction): {
  label: string;
  classes: string;
} {
  switch (action) {
    case 'register':
      return {
        label: 'Signed Up',
        classes: 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]',
      };
    case 'login':
      return {
        label: 'Logged In',
        classes: 'bg-[#ECFDF5] text-[#2E7D5B] border-[#A7F3D0]',
      };
    case 'admin_login':
      return {
        label: 'Admin Login',
        classes: 'bg-[#FEF2F2] text-[#DC354B] border-[#FECACA]',
      };
    case 'logout':
      return {
        label: 'Logged Out',
        classes: 'bg-[#F3F4F6] text-[#4B5563] border-[#E5E7EB]',
      };
  }
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({ onToast }) => {
  const queryClient = useQueryClient();
  const [section, setSection] = useState<AdminSection>('overview');
  const [sessionFilter, setSessionFilter] = useState<'all' | 'logged_in' | 'logged_out'>('all');
  const [userSearch, setUserSearch] = useState('');

  const { data: overview, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ['admin-overview'],
    queryFn: () => bookieApi.getAdminOverview(),
    staleTime: 2_000,
    refetchInterval: 3_000,
  });

  const userSessions = overview?.userSessions || [];
  const loginEvents = overview?.loginEvents || [];

  const loggedInCount = useMemo(
    () => userSessions.filter((u) => u.sessionStatus === 'logged_in').length,
    [userSessions]
  );
  const loggedOutCount = useMemo(
    () => userSessions.filter((u) => u.sessionStatus === 'logged_out').length,
    [userSessions]
  );

  const filteredSessions = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return userSessions.filter((u) => {
      if (sessionFilter !== 'all' && u.sessionStatus !== sessionFilter) return false;
      if (!q) return true;
      return (
        u.fullName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.phone.toLowerCase().includes(q)
      );
    });
  }, [userSessions, sessionFilter, userSearch]);

  // Live 25-User Race Condition Demo State
  const [raceRunning, setRaceRunning] = useState(false);
  const [raceResult, setRaceResult] = useState<{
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
  } | null>(null);

  // Add Ground Form State
  const [newName, setNewName] = useState('');
  const [newArea, setNewArea] = useState('');
  const [newAddress, setNewAddress] = useState('');
  const [newPrice, setNewPrice] = useState(0);
  const [newSports, setNewSports] = useState<SportType[]>(['Cricket']);
  const [creatingGround, setCreatingGround] = useState(false);

  // Slot Maintenance Blocker State
  const dates = getRollingISTDates(7);
  const [maintGroundId, setMaintGroundId] = useState('ground-koramangala');
  const [maintDate, setMaintDate] = useState(dates[0]);
  const { data: maintSlotsData, refetch: refetchMaintSlots } = useQuery({
    queryKey: ['slots', maintGroundId, maintDate],
    queryFn: () => bookieApi.getGroundSlots(maintGroundId, maintDate),
    enabled: section === 'grounds',
    staleTime: 5_000,
  });

  // Gate Check-In State
  const [qrInput, setQrInput] = useState('');
  const [bookingIdInput, setBookingIdInput] = useState('');
  const [pinInput, setPinInput] = useState('');
  const [checkinBusy, setCheckinBusy] = useState(false);
  const [checkedInBooking, setCheckedInBooking] = useState<Booking | null>(null);
  const [banPendingUid, setBanPendingUid] = useState<string | null>(null);

  const handleToggleUserBan = async (uid: string, displayName: string, currentlyBanned: boolean) => {
    setBanPendingUid(uid);
    try {
      const nextBanned = !currentlyBanned;
      await bookieApi.setUserBanStatus(
        uid,
        nextBanned,
        nextBanned ? 'Suspended by admin via customer directory' : 'Reinstated by admin'
      );
      onToast(
        nextBanned ? 'info' : 'success',
        nextBanned
          ? `Suspended ${displayName}. Account is blocked from signing in and booking.`
          : `Unsuspended ${displayName}. Account access restored.`
      );
      await refetch();
    } catch (err) {
      onToast('error', (err as Error).message || 'Could not update account status.');
    } finally {
      setBanPendingUid(null);
    }
  };

  const handleRunRaceDemo = async () => {
    setRaceRunning(true);
    try {
      const res = await bookieApi.runDemoRaceTest();
      setRaceResult(res);
      onToast(
        res.passed ? 'success' : 'error',
        `25-User Race Demo: ${res.winnerCount} winner, ${res.conflictCount} conflicts (P95: ${res.p95Ms}ms)`
      );
      void refetch();
    } catch (e) {
      onToast('error', (e as Error).message || 'Race demo failed.');
    } finally {
      setRaceRunning(false);
    }
  };

  const handleDownloadCsv = async () => {
    try {
      await bookieApi.downloadSdgCsv();
      onToast('success', 'Downloaded monthly SDG 3 & SDG 11 CSV report.');
    } catch (e) {
      onToast('error', (e as Error).message);
    }
  };

  const handleCreateGround = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newArea.trim() || !newAddress.trim() || newSports.length === 0) {
      onToast('error', 'Please fill in ground name, area, address, and at least one sport.');
      return;
    }
    setCreatingGround(true);
    try {
      await bookieApi.createGround({
        name: newName.trim(),
        area: newArea.trim(),
        address: newAddress.trim(),
        city: 'Bengaluru',
        distanceKm: 3.2,
        lat: 12.9716,
        lng: 77.5946,
        sportTypes: newSports,
        pricePerHour: Number(newPrice) || 0,
        amenities: ['Drinking Water', 'First Aid', 'LED Lights'],
      });
      setNewName('');
      setNewArea('');
      setNewAddress('');
      setNewPrice(0);
      onToast('success', 'New community ground added with 7-day IST slots.');
      await queryClient.invalidateQueries({ queryKey: ['grounds'] });
      await refetch();
    } catch (err) {
      onToast('error', (err as Error).message);
    } finally {
      setCreatingGround(false);
    }
  };

  const handleToggleGroundActive = async (groundId: string, currentlyActive: boolean) => {
    try {
      await bookieApi.updateGround(groundId, { isActive: !currentlyActive });
      onToast('info', `Venue marked ${!currentlyActive ? 'active' : 'inactive'}.`);
      await queryClient.invalidateQueries({ queryKey: ['grounds'] });
      await refetch();
    } catch (err) {
      onToast('error', (err as Error).message);
    }
  };

  const handleToggleMaintenance = async (slotId: string, currentlyMaint: boolean) => {
    try {
      await bookieApi.toggleSlotMaintenance({
        groundId: maintGroundId,
        slotId,
        maintenance: !currentlyMaint,
        reason: !currentlyMaint ? 'Scheduled turf maintenance' : undefined,
      });
      onToast(
        'success',
        !currentlyMaint ? `Locked ${slotId} for maintenance.` : `Reopened ${slotId}.`
      );
      await refetchMaintSlots();
      await queryClient.invalidateQueries({ queryKey: ['slots', maintGroundId, maintDate] });
    } catch (err) {
      onToast('error', (err as Error).message);
    }
  };

  const handleVerifyCheckin = async (e: React.FormEvent) => {
    e.preventDefault();
    setCheckinBusy(true);
    setCheckedInBooking(null);
    try {
      const payload = qrInput.trim()
        ? { qrPayload: qrInput.trim() }
        : { bookingId: bookingIdInput.trim(), checkinPin: pinInput.trim() };
      const { booking } = await bookieApi.verifyCheckin(payload);
      setCheckedInBooking(booking);
      setQrInput('');
      setBookingIdInput('');
      setPinInput('');
      onToast('success', `Gate Check-In verified for ${booking.userName}!`);
      void refetch();
    } catch (err) {
      onToast('error', (err as Error).message);
    } finally {
      setCheckinBusy(false);
    }
  };

  if (isLoading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        <div className="h-10 w-64 rounded-lg skeleton-shimmer" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 rounded-2xl skeleton-shimmer" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !overview) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10">
        <div role="alert" className="rounded-2xl bg-white border border-[#FECACA] p-6 text-sm text-[#B91C1C]">
          Could not load Admin Dashboard. Verify your account has admin permissions.
        </div>
      </div>
    );
  }

  const maxBucket = Math.max(1, ...overview.busyHourHeatmap.map((b) => b.count));

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#6B7280]">
            Municipal Sports Operations · NBA PO6 &amp; UN SDGs 3 &amp; 11
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-[#111827]">
            Admin Command Center
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-2 rounded-xl bg-white border border-[#EEEEEE] px-3 py-2 text-xs text-[#374151]">
            <span className="w-2 h-2 rounded-full bg-[#10B981] animate-pulse" />
            <span className="font-semibold">Live</span>
            <span className="text-[#9CA3AF]">·</span>
            <span className="font-mono text-[11px] text-[#6B7280] tabular-nums">
              {overview.timestampIST ? overview.timestampIST.slice(11, 19) : 'Syncing'} IST
            </span>
          </div>
          <button
            type="button"
            onClick={() => void refetch()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-white hover:bg-[#F9FAFB] border border-[#D1D5DB] text-[#374151] px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? 'animate-spin text-[#DC354B]' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadCsv}
            className="inline-flex items-center gap-2 rounded-xl bg-[#111827] hover:bg-[#1F2937] text-white px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Export SDG 3 &amp; 11 CSV</span>
          </button>
        </div>
      </div>

      {/* Refund Alert Callout */}
      {overview.refundAlerts.length > 0 && (
        <div
          role="alert"
          className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] p-4 flex items-start gap-3"
        >
          <AlertTriangle className="w-5 h-5 text-[#DC354B] shrink-0 mt-0.5" />
          <div className="text-xs text-[#991B1B]">
            <p className="font-bold">
              {overview.refundAlerts.length} booking(s) flagged for Refund Review
            </p>
            <p className="mt-0.5">
              Payment settled after 5-minute slot hold expiry. Inspect under Bookings &amp; Payments to process refund.
            </p>
          </div>
        </div>
      )}

      {/* Admin Sub-Navigation */}
      <div
        role="tablist"
        aria-label="Admin sections"
        className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-white border border-[#EEEEEE] p-1"
      >
        {([
          ['overview', 'Overview & SDG Impact', BarChart3],
          ['users', `Live Users & Logins (${loggedInCount} Online)`, Activity],
          ['bookings', 'Bookings & Payments', Users],
          ['grounds', 'Grounds & Maintenance', Wrench],
          ['checkin', 'Gate Check-In & Issues', QrCode],
        ] as const).map(([key, label, Icon]) => (
          <button
            key={key}
            role="tab"
            type="button"
            aria-selected={section === key}
            onClick={() => setSection(key)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              section === key
                ? 'bg-[#DC354B] text-white'
                : 'text-[#4B5563] hover:bg-[#F2F5F9] hover:text-[#111827]'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {/* TAB 1: OVERVIEW & SDG METRICS */}
      {section === 'overview' && (
        <div className="space-y-6">
          {/* 4-Column KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              {
                label: 'Confirmed Bookings',
                value: overview.sdgMetrics.totalBookings,
                sub: `${overview.sdgMetrics.confirmedHours} total play hours`,
              },
              {
                label: 'Free Community Hours (₹0)',
                value: overview.sdgMetrics.freeCommunityHours,
                sub: 'SDG 11 public space equity',
              },
              {
                label: 'Active Youth Players',
                value: overview.sdgMetrics.activeYouthCount,
                sub: `${overview.sdgMetrics.openMatchesHosted} open matches hosted`,
              },
              {
                label: 'Est. Health Impact',
                value: `${overview.sdgMetrics.estimatedCaloriesBurned.toLocaleString('en-IN')} kcal`,
                sub: `U18: ${overview.sdgMetrics.under18Bookings} · Women Priority: ${overview.sdgMetrics.womenPriorityBookings}`,
              },
            ].map((kpi) => (
              <div
                key={kpi.label}
                className="rounded-2xl bg-white border border-[#EEEEEE] p-5"
              >
                <p className="text-xs font-medium text-[#6B7280]">{kpi.label}</p>
                <p className="font-display text-2xl font-extrabold text-[#111827] tabular-nums mt-1.5">
                  {kpi.value}
                </p>
                <p className="text-[11px] text-[#6B7280] mt-1">{kpi.sub}</p>
              </div>
            ))}
          </div>

          {/* Live User Login / Logout Quick Strip */}
          <section className="rounded-2xl bg-white border border-[#EEEEEE] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-5 text-xs">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-[#10B981]" />
                <span className="text-[#6B7280]">Currently Logged In:</span>
                <span className="font-display font-extrabold text-sm text-[#111827] tabular-nums">
                  {loggedInCount}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-[#9CA3AF]" />
                <span className="text-[#6B7280]">Logged Out:</span>
                <span className="font-display font-extrabold text-sm text-[#111827] tabular-nums">
                  {loggedOutCount}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Activity className="w-3.5 h-3.5 text-[#DC354B]" />
                <span className="text-[#6B7280]">Recorded Auth Events:</span>
                <span className="font-display font-extrabold text-sm text-[#111827] tabular-nums">
                  {loginEvents.length}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSection('users')}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#DC354B] px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <UserCheck className="w-3.5 h-3.5" />
              <span>View Real-Time User Logins</span>
            </button>
          </section>

          {/* Busy-Hour Demand Heatmap */}
          <section className="rounded-2xl bg-white border border-[#EEEEEE] p-6">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="font-display text-base font-bold text-[#111827]">
                  Busy-Hour Demand Heatmap (06:00 – 21:00 IST)
                </h2>
                <p className="text-xs text-[#6B7280] mt-0.5">
                  Peak slot utilization across all community grounds and turfs
                </p>
              </div>
            </div>
            <div className="grid grid-cols-8 sm:grid-cols-16 gap-2 items-end h-36 pt-4">
              {overview.busyHourHeatmap.map((bucket) => {
                const heightPct = Math.max(10, Math.round((bucket.count / maxBucket) * 100));
                return (
                  <div key={bucket.hour} className="flex flex-col items-center gap-1.5 h-full justify-end">
                    <span className="text-[10px] font-mono tabular-nums text-[#6B7280]">
                      {bucket.count}
                    </span>
                    <div
                      className={`w-full rounded-t-md transition-all ${
                        bucket.count === 0
                          ? 'bg-[#E5E7EB]'
                          : bucket.count >= maxBucket * 0.7
                            ? 'bg-[#DC354B]'
                            : 'bg-[#2E7D5B]'
                      }`}
                      style={{ height: `${heightPct}%` }}
                    />
                    <span className="text-[10px] font-mono text-[#6B7280]">
                      {String(bucket.hour).padStart(2, '0')}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Demo Mode Live 25-User Race Condition Proof */}
          {overview.mode === 'demo' && (
            <section className="rounded-2xl bg-white border border-[#EEEEEE] p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h2 className="font-display text-base font-bold text-[#111827] flex items-center gap-2">
                    <Zap className="w-4 h-4 text-[#DC354B]" />
                    <span>Atomic Concurrency Verification (25-User Race Condition Demo)</span>
                  </h2>
                  <p className="text-xs text-[#6B7280] mt-1">
                    Fires 25 simultaneous distinct-user slot holds against the exact same IST slot and proves strictly 1 winner + 24 HTTP 409 conflicts.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={raceRunning}
                  onClick={handleRunRaceDemo}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#DC354B] hover:bg-[#C42D41] text-white px-4 py-2.5 text-xs font-semibold transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Zap className="w-4 h-4" />
                  <span>
                    {raceRunning ? 'Running 25 concurrent holds...' : 'Run Live 25-User Race Condition Demo'}
                  </span>
                </button>
              </div>

              {raceResult && (
                <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E7EB] p-4 grid grid-cols-2 sm:grid-cols-5 gap-4 text-xs">
                  <div>
                    <span className="text-[#6B7280] block">Status</span>
                    <span
                      className={`font-bold ${
                        raceResult.passed ? 'text-[#2E7D5B]' : 'text-[#DC354B]'
                      }`}
                    >
                      {raceResult.passed ? 'PASS (Atomic)' : 'FAIL'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#6B7280] block">Winners (201)</span>
                    <span className="font-mono font-bold text-[#111827] tabular-nums">
                      {raceResult.winnerCount} / {raceResult.concurrentUsers}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#6B7280] block">Conflicts (409)</span>
                    <span className="font-mono font-bold text-[#111827] tabular-nums">
                      {raceResult.conflictCount}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#6B7280] block">P50 / P95 Latency</span>
                    <span className="font-mono font-bold text-[#111827] tabular-nums">
                      {raceResult.p50Ms}ms / {raceResult.p95Ms}ms
                    </span>
                  </div>
                  <div>
                    <span className="text-[#6B7280] block">Target Slot</span>
                    <span className="font-mono text-[#374151]">{raceResult.slotId}</span>
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* TAB 2: LIVE USERS & REAL-TIME LOGIN / LOGOUT DATA */}
      {section === 'users' && (
        <div className="space-y-6">
          {/* 4-Column Real-Time Auth KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl bg-white border border-[#EEEEEE] p-5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-[#6B7280]">Currently Logged In</p>
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2E7D5B]">
                  <span className="w-2 h-2 rounded-full bg-[#10B981] animate-pulse" />
                  Live
                </span>
              </div>
              <p className="font-display text-2xl font-extrabold text-[#2E7D5B] tabular-nums mt-1.5">
                {loggedInCount}
              </p>
              <p className="text-[11px] text-[#6B7280] mt-1">Active authenticated sessions</p>
            </div>
            <div className="rounded-2xl bg-white border border-[#EEEEEE] p-5">
              <p className="text-xs font-medium text-[#6B7280]">Logged Out Users</p>
              <p className="font-display text-2xl font-extrabold text-[#374151] tabular-nums mt-1.5">
                {loggedOutCount}
              </p>
              <p className="text-[11px] text-[#6B7280] mt-1">Signed out or inactive accounts</p>
            </div>
            <div className="rounded-2xl bg-white border border-[#EEEEEE] p-5">
              <p className="text-xs font-medium text-[#6B7280]">Total Registered Users</p>
              <p className="font-display text-2xl font-extrabold text-[#111827] tabular-nums mt-1.5">
                {userSessions.length}
              </p>
              <p className="text-[11px] text-[#6B7280] mt-1">Phone/Email, Gmail &amp; Admin accounts</p>
            </div>
            <div className="rounded-2xl bg-white border border-[#EEEEEE] p-5">
              <p className="text-xs font-medium text-[#6B7280]">Auth Activity Events</p>
              <p className="font-display text-2xl font-extrabold text-[#111827] tabular-nums mt-1.5">
                {loginEvents.length}
              </p>
              <p className="text-[11px] text-[#6B7280] mt-1">Real-time sign-in &amp; sign-out audit</p>
            </div>
          </div>

          {/* Live User Sessions Table */}
          <section className="rounded-2xl bg-white border border-[#EEEEEE] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#EEEEEE] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-sm font-bold text-[#111827]">
                  User Login &amp; Logout Status ({filteredSessions.length})
                </h2>
                <p className="text-[11px] text-[#6B7280] mt-0.5">
                  Auto-updates every 3 seconds with real-time login/logout timestamps in IST
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center rounded-lg bg-[#F2F5F9] p-0.5 text-xs">
                  {([
                    ['all', `All (${userSessions.length})`],
                    ['logged_in', `Logged In (${loggedInCount})`],
                    ['logged_out', `Logged Out (${loggedOutCount})`],
                  ] as const).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setSessionFilter(key)}
                      className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                        sessionFilter === key
                          ? 'bg-white text-[#111827] shadow-xs'
                          : 'text-[#6B7280] hover:text-[#111827]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder="Filter by name, email, phone..."
                    aria-label="Filter users"
                    className="rounded-lg border border-[#D1D5DB] bg-white pl-8 pr-3 py-1.5 text-xs text-[#111827] w-56 focus:outline-none focus:ring-2 focus:ring-[#DC354B]/20 focus:border-[#DC354B]"
                  />
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F8FAFC] text-[#6B7280] border-b border-[#EEEEEE]">
                  <tr>
                    <th className="px-4 py-3 font-semibold">User</th>
                    <th className="px-4 py-3 font-semibold">Contact (Email / Phone)</th>
                    <th className="px-4 py-3 font-semibold">Method</th>
                    <th className="px-4 py-3 font-semibold">Live Status</th>
                    <th className="px-4 py-3 font-semibold">Last Login (IST)</th>
                    <th className="px-4 py-3 font-semibold">Last Logout (IST)</th>
                    <th className="px-4 py-3 font-semibold text-right">Logins</th>
                    <th className="px-4 py-3 font-semibold text-right">Access</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F3F4F6]">
                  {filteredSessions.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-[#6B7280]">
                        No user sessions match the current filter.
                      </td>
                    </tr>
                  ) : (
                    filteredSessions.map((u) => {
                      const online = u.sessionStatus === 'logged_in';
                      const suspended = Boolean(u.isBanned);
                      const isBusyBan = banPendingUid === u.uid;
                      return (
                        <tr key={u.uid} className="hover:bg-[#FAFBFC]">
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2">
                              <span
                                className={`w-2 h-2 rounded-full shrink-0 ${
                                  suspended
                                    ? 'bg-[#DC354B]'
                                    : online
                                      ? 'bg-[#10B981]'
                                      : 'bg-[#9CA3AF]'
                                }`}
                              />
                              <div>
                                <div className="font-semibold text-[#111827] flex items-center gap-1.5">
                                  <span>{u.fullName}</span>
                                  {u.isAdmin && (
                                    <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-[#FEF2F2] text-[#DC354B]">
                                      Admin
                                    </span>
                                  )}
                                  {suspended && (
                                    <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-[#FEF2F2] text-[#B91C1C] border border-[#FECACA]">
                                      Suspended
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10px] font-mono text-[#9CA3AF]">{u.uid}</div>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="text-[#111827]">{u.email || '—'}</div>
                            <div className="text-[11px] font-mono text-[#6B7280]">
                              {u.phone || '—'}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-[#4B5563] font-medium">
                            {formatProviderLabel(u.authProvider)}
                          </td>
                          <td className="px-4 py-3">
                            {suspended ? (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] text-[11px] font-bold">
                                <Ban className="w-3 h-3" />
                                Suspended
                              </span>
                            ) : online ? (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#ECFDF5] border border-[#A7F3D0] text-[#2E7D5B] text-[11px] font-bold">
                                <LogIn className="w-3 h-3" />
                                Logged In
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#F3F4F6] border border-[#E5E7EB] text-[#4B5563] text-[11px] font-semibold">
                                <LogOut className="w-3 h-3" />
                                Logged Out
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px] text-[#374151] tabular-nums">
                            {formatISTDateTime(u.lastLoginAt)}
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px] text-[#6B7280] tabular-nums">
                            {formatISTDateTime(u.lastLogoutAt)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-bold text-[#111827] tabular-nums">
                            {u.loginCount}
                          </td>
                          <td className="px-4 py-3 text-right">
                            {u.isAdmin ? (
                              <span className="text-[11px] text-[#9CA3AF]">Protected</span>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusyBan}
                                onClick={() =>
                                  void handleToggleUserBan(
                                    u.uid,
                                    u.fullName || u.email || u.uid,
                                    suspended
                                  )
                                }
                                aria-label={`${suspended ? 'Unsuspend' : 'Suspend'} ${u.fullName || u.email || u.uid}`}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors disabled:opacity-60 cursor-pointer ${
                                  suspended
                                    ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#2E7D5B] hover:bg-[#D1FAE5]'
                                    : 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] hover:bg-[#FEE2E2]'
                                }`}
                              >
                                <Ban className="w-3 h-3" />
                                <span>
                                  {isBusyBan ? 'Saving...' : suspended ? 'Unsuspend' : 'Suspend'}
                                </span>
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Real-Time Login / Logout Event Timeline */}
          <section className="rounded-2xl bg-white border border-[#EEEEEE] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#EEEEEE] flex items-center justify-between">
              <div>
                <h2 className="font-display text-sm font-bold text-[#111827]">
                  Real-Time Login &amp; Logout Activity Feed ({loginEvents.length})
                </h2>
                <p className="text-[11px] text-[#6B7280] mt-0.5">
                  Chronological log of every user sign-up, login, and logout across the app
                </p>
              </div>
            </div>
            <div className="divide-y divide-[#F3F4F6] max-h-96 overflow-y-auto">
              {loginEvents.length === 0 ? (
                <p className="p-5 text-xs text-[#6B7280]">No login or logout events recorded yet.</p>
              ) : (
                loginEvents.map((ev) => {
                  const badge = formatAuthAction(ev.action);
                  const Icon =
                    ev.action === 'logout'
                      ? LogOut
                      : ev.action === 'register'
                        ? UserPlus
                        : LogIn;
                  return (
                    <div
                      key={ev.id}
                      className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs hover:bg-[#FAFBFC]"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-bold shrink-0 ${badge.classes}`}
                        >
                          <Icon className="w-3 h-3" />
                          {badge.label}
                        </span>
                        <div className="min-w-0">
                          <p className="font-semibold text-[#111827] truncate">
                            {ev.fullName}{' '}
                            <span className="font-normal text-[#6B7280]">
                              ({ev.email || ev.phone || ev.uid})
                            </span>
                          </p>
                          <p className="text-[11px] text-[#6B7280]">
                            via {formatProviderLabel(ev.authProvider)}
                            {ev.phone ? ` · ${ev.phone}` : ''}
                          </p>
                        </div>
                      </div>
                      <span className="font-mono text-[11px] text-[#4B5563] tabular-nums shrink-0">
                        {formatISTDateTime(ev.timestampIST)}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: BOOKINGS, CUSTOMERS & PAYMENTS */}
      {section === 'bookings' && (
        <div className="space-y-6">
          <section className="rounded-2xl bg-white border border-[#EEEEEE] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#EEEEEE]">
              <h2 className="font-display text-sm font-bold text-[#111827]">
                Bookings Ledger ({overview.bookings.length})
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F8FAFC] text-[#6B7280] border-b border-[#EEEEEE]">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Booking ID</th>
                    <th className="px-4 py-3 font-semibold">Player</th>
                    <th className="px-4 py-3 font-semibold">Venue &amp; Slot (IST)</th>
                    <th className="px-4 py-3 font-semibold">Amount</th>
                    <th className="px-4 py-3 font-semibold">PIN</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F3F4F6]">
                  {overview.bookings.map((b) => (
                    <tr key={b.id} className="hover:bg-[#FAFBFC]">
                      <td className="px-4 py-3 font-mono font-semibold text-[#111827]">{b.id}</td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-[#111827]">{b.userName}</div>
                        <div className="text-[11px] text-[#6B7280]">{b.userEmail}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-[#111827]">{b.groundName}</div>
                        <div className="text-[11px] text-[#6B7280] font-mono tabular-nums">
                          {b.dateIST} · {b.startTime}–{b.endTime} ({b.sport})
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums font-semibold">
                        ₹{b.amountInRupees}
                      </td>
                      <td className="px-4 py-3 font-mono font-bold text-[#DC354B]">
                        {b.checkinPin || '—'}
                      </td>
                      <td className="px-4 py-3 capitalize font-semibold">
                        {b.status.replace('_', ' ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="rounded-2xl bg-white border border-[#EEEEEE] overflow-hidden">
              <div className="px-5 py-4 border-b border-[#EEEEEE]">
                <h2 className="font-display text-sm font-bold text-[#111827]">
                  Registered Players ({overview.customers.length})
                </h2>
              </div>
              <div className="divide-y divide-[#F3F4F6] max-h-80 overflow-y-auto">
                {overview.customers.map((c) => {
                  const isAdminAccount = c.role === 'admin' || c.authProvider === 'admin';
                  const suspended = Boolean(c.isBanned);
                  const noShows = Number(c.noShowCount || 0);
                  const isBusyBan = banPendingUid === c.uid;
                  return (
                    <div
                      key={c.uid}
                      className="px-5 py-3 flex items-center justify-between gap-3 text-xs hover:bg-[#FAFBFC]"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-[#111827] flex items-center gap-1.5 flex-wrap">
                          <span className="truncate">{c.fullName || c.email}</span>
                          {suspended && (
                            <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-[#FEF2F2] text-[#B91C1C] border border-[#FECACA]">
                              Suspended
                            </span>
                          )}
                          {noShows > 0 && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#FFFBEB] text-[#B45309] border border-[#FDE68A]">
                              No-shows: {noShows}
                            </span>
                          )}
                        </div>
                        <div className="text-[#6B7280] truncate">
                          {c.email || '—'} {c.phone ? `· ${c.phone}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2.5 shrink-0">
                        <span className="text-[11px] font-mono uppercase text-[#6B7280]">
                          {c.preferredLang}
                        </span>
                        {!isAdminAccount && (
                          <button
                            type="button"
                            disabled={isBusyBan}
                            onClick={() =>
                              void handleToggleUserBan(
                                c.uid,
                                c.fullName || c.email || c.uid,
                                suspended
                              )
                            }
                            aria-label={`${suspended ? 'Unsuspend' : 'Suspend'} customer ${c.fullName || c.email || c.uid}`}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors disabled:opacity-60 cursor-pointer ${
                              suspended
                                ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#2E7D5B] hover:bg-[#D1FAE5]'
                                : 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] hover:bg-[#FEE2E2]'
                            }`}
                          >
                            <Ban className="w-3 h-3" />
                            <span>
                              {isBusyBan ? 'Saving...' : suspended ? 'Unsuspend' : 'Suspend'}
                            </span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            <section className="rounded-2xl bg-white border border-[#EEEEEE] overflow-hidden">
              <div className="px-5 py-4 border-b border-[#EEEEEE]">
                <h2 className="font-display text-sm font-bold text-[#111827]">
                  Payment Reconciliation ({overview.payments.length})
                </h2>
              </div>
              <div className="divide-y divide-[#F3F4F6] max-h-72 overflow-y-auto">
                {overview.payments.length === 0 ? (
                  <p className="p-5 text-xs text-[#6B7280]">No paid settlements recorded yet.</p>
                ) : (
                  overview.payments.map((p) => (
                    <div
                      key={p.gatewayPaymentId}
                      className="px-5 py-3 flex items-center justify-between text-xs"
                    >
                      <div>
                        <div className="font-mono font-semibold text-[#111827]">
                          {p.gatewayPaymentId}
                        </div>
                        <div className="text-[#6B7280]">
                          Booking {p.bookingId} · {p.method}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-mono font-bold tabular-nums text-[#2E7D5B]">
                          ₹{(p.amountInPaise / 100).toFixed(0)}
                        </div>
                        <div className="text-[11px] text-[#6B7280]">{p.status}</div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* TAB 3: GROUNDS CRUD & SLOT MAINTENANCE BLOCKER */}
      {section === 'grounds' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Add Ground Form */}
          <form
            onSubmit={handleCreateGround}
            className="lg:col-span-5 rounded-2xl bg-white border border-[#EEEEEE] p-6 space-y-4"
          >
            <h2 className="font-display text-base font-bold text-[#111827] flex items-center gap-1.5">
              <Plus className="w-4 h-4 text-[#DC354B]" />
              <span>Add Community Ground / Turf</span>
            </h2>
            <div>
              <label htmlFor="ag-name" className="block text-xs font-medium text-[#374151] mb-1">
                Venue Name
              </label>
              <input
                id="ag-name"
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Malleshwaram Youth Oval"
                className="w-full rounded-lg border border-[#D1D5DB] px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="ag-area" className="block text-xs font-medium text-[#374151] mb-1">
                  Area
                </label>
                <input
                  id="ag-area"
                  type="text"
                  required
                  value={newArea}
                  onChange={(e) => setNewArea(e.target.value)}
                  placeholder="Malleshwaram"
                  className="w-full rounded-lg border border-[#D1D5DB] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="ag-price" className="block text-xs font-medium text-[#374151] mb-1">
                  Price / hr (₹0 = Free)
                </label>
                <input
                  id="ag-price"
                  type="number"
                  min={0}
                  value={newPrice}
                  onChange={(e) => setNewPrice(Number(e.target.value))}
                  className="w-full rounded-lg border border-[#D1D5DB] px-3 py-2 text-sm font-mono"
                />
              </div>
            </div>
            <div>
              <label htmlFor="ag-addr" className="block text-xs font-medium text-[#374151] mb-1">
                Address
              </label>
              <input
                id="ag-addr"
                type="text"
                required
                value={newAddress}
                onChange={(e) => setNewAddress(e.target.value)}
                placeholder="8th Cross, Malleshwaram, Bengaluru"
                className="w-full rounded-lg border border-[#D1D5DB] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <span className="block text-xs font-medium text-[#374151] mb-1.5">Sports</span>
              <div className="flex flex-wrap gap-1.5">
                {SPORT_TYPES.map((sp) => {
                  const picked = newSports.includes(sp);
                  return (
                    <button
                      key={sp}
                      type="button"
                      onClick={() =>
                        setNewSports((prev) =>
                          picked ? prev.filter((x) => x !== sp) : [...prev, sp]
                        )
                      }
                      className={`px-2.5 py-1 rounded-lg border text-xs font-semibold cursor-pointer ${
                        picked
                          ? 'bg-[#DC354B] text-white border-[#DC354B]'
                          : 'bg-white text-[#374151] border-[#D1D5DB]'
                      }`}
                    >
                      {sp}
                    </button>
                  );
                })}
              </div>
            </div>
            <button
              type="submit"
              disabled={creatingGround}
              className="w-full rounded-xl bg-[#DC354B] hover:bg-[#C42D41] text-white font-semibold text-sm py-2.5 px-4 transition-colors cursor-pointer"
            >
              {creatingGround ? 'Creating...' : 'Create Ground'}
            </button>
          </form>

          {/* Existing Grounds + Maintenance Locker */}
          <div className="lg:col-span-7 space-y-6">
            <section className="rounded-2xl bg-white border border-[#EEEEEE] p-5 space-y-3">
              <h2 className="font-display text-sm font-bold text-[#111827]">
                Managed Venues ({overview.grounds.length})
              </h2>
              <div className="divide-y divide-[#F3F4F6]">
                {overview.grounds.map((g) => (
                  <div key={g.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <p className="font-semibold text-[#111827]">{g.name}</p>
                      <p className="text-[#6B7280]">
                        {g.area} · {g.pricePerHour === 0 ? '₹0 Free' : `₹${g.pricePerHour}/hr`}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleToggleGroundActive(g.id, g.isActive)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                        g.isActive
                          ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#2E7D5B]'
                          : 'border-[#D1D5DB] bg-[#F3F4F6] text-[#6B7280]'
                      }`}
                    >
                      {g.isActive ? 'Active' : 'Paused'}
                    </button>
                  </div>
                ))}
              </div>
            </section>

            <section className="rounded-2xl bg-white border border-[#EEEEEE] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-sm font-bold text-[#111827]">
                  Maintenance Slot Blocker
                </h2>
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Select venue for maintenance"
                    value={maintGroundId}
                    onChange={(e) => setMaintGroundId(e.target.value)}
                    className="rounded-lg border border-[#D1D5DB] px-2.5 py-1.5 text-xs"
                  >
                    {overview.grounds.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Select date for maintenance"
                    value={maintDate}
                    onChange={(e) => setMaintDate(e.target.value)}
                    className="rounded-lg border border-[#D1D5DB] px-2.5 py-1.5 text-xs font-mono"
                  >
                    {dates.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-4 sm:grid-cols-8 gap-2">
                {(maintSlotsData?.slots || []).map((slot) => {
                  const isMaint = slot.status === 'maintenance';
                  const isBooked = slot.status === 'booked';
                  return (
                    <button
                      key={slot.id}
                      type="button"
                      disabled={isBooked}
                      onClick={() => handleToggleMaintenance(slot.id, isMaint)}
                      title={isBooked ? 'Booked slot' : isMaint ? 'Unlock slot' : 'Lock for maintenance'}
                      className={`rounded-lg border p-2 text-center text-[11px] font-mono transition-colors ${
                        isMaint
                          ? 'bg-[#FEF3C7] border-[#F59E0B] text-[#92400E] cursor-pointer'
                          : isBooked
                            ? 'bg-[#E5E7EB] border-[#D1D5DB] text-[#9CA3AF] cursor-not-allowed'
                            : 'bg-[#ECFDF5] border-[#A7F3D0] text-[#2E7D5B] hover:border-[#2E7D5B] cursor-pointer'
                      }`}
                    >
                      <div className="font-bold">{slot.startTime}</div>
                      <div className="text-[9px] font-sans">
                        {isMaint ? 'Locked' : isBooked ? 'Booked' : 'Open'}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* TAB 4: GATE CHECK-IN VERIFIER & ISSUES */}
      {section === 'checkin' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleVerifyCheckin}
            className="lg:col-span-6 rounded-2xl bg-white border border-[#EEEEEE] p-6 space-y-4"
          >
            <h2 className="font-display text-base font-bold text-[#111827] flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-[#DC354B]" />
              <span>Caretaker Gate QR / PIN Verifier</span>
            </h2>
            <p className="text-xs text-[#6B7280]">
              Paste a scanned HMAC QR payload OR enter the Booking ID + 4-digit gate PIN.
            </p>

            <div>
              <label htmlFor="chk-qr" className="block text-xs font-medium text-[#374151] mb-1">
                Signed QR Payload (Optional)
              </label>
              <input
                id="chk-qr"
                type="text"
                value={qrInput}
                onChange={(e) => setQrInput(e.target.value)}
                placeholder="bookie.v1...."
                className="w-full rounded-lg border border-[#D1D5DB] px-3 py-2 text-xs font-mono"
              />
            </div>

            <div className="text-center text-[11px] text-[#9CA3AF]">— OR verify with Booking ID + PIN —</div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="chk-bid" className="block text-xs font-medium text-[#374151] mb-1">
                  Booking ID
                </label>
                <input
                  id="chk-bid"
                  type="text"
                  value={bookingIdInput}
                  onChange={(e) => setBookingIdInput(e.target.value)}
                  placeholder="BK-DEMO-101"
                  className="w-full rounded-lg border border-[#D1D5DB] px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label htmlFor="chk-pin" className="block text-xs font-medium text-[#374151] mb-1">
                  4-Digit PIN
                </label>
                <input
                  id="chk-pin"
                  type="text"
                  maxLength={4}
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  placeholder="1234"
                  className="w-full rounded-lg border border-[#D1D5DB] px-3 py-2 text-sm font-mono"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={checkinBusy}
              className="w-full rounded-xl bg-[#DC354B] hover:bg-[#C42D41] text-white font-semibold text-sm py-2.5 px-4 transition-colors cursor-pointer"
            >
              {checkinBusy ? 'Verifying...' : 'Verify & Check In Player'}
            </button>

            {checkedInBooking && (
              <div className="rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] p-4 text-xs text-[#2E7D5B] flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">Checked In Successfully</p>
                  <p className="mt-0.5">
                    {checkedInBooking.userName} · {checkedInBooking.groundName} ({checkedInBooking.dateIST}{' '}
                    {checkedInBooking.startTime} IST)
                  </p>
                </div>
              </div>
            )}
          </form>

          <section className="lg:col-span-6 rounded-2xl bg-white border border-[#EEEEEE] p-6 space-y-4">
            <h2 className="font-display text-base font-bold text-[#111827]">
              Reported Ground Issues ({overview.issues.length})
            </h2>
            {overview.issues.length === 0 ? (
              <p className="text-xs text-[#6B7280]">No maintenance or safety issues reported yet.</p>
            ) : (
              <div className="space-y-3 max-h-80 overflow-y-auto">
                {overview.issues.map((iss) => (
                  <div
                    key={iss.id}
                    className="rounded-xl border border-[#EEEEEE] bg-[#FAFBFC] p-3.5 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#111827]">{iss.groundName}</span>
                      <span className="capitalize font-semibold text-[#B45309]">{iss.category}</span>
                    </div>
                    <p className="text-[#4B5563] leading-relaxed">{iss.description}</p>
                    <p className="text-[11px] text-[#9CA3AF]">
                      Reported by {iss.reporterName} · {iss.createdAt.slice(0, 16).replace('T', ' ')} IST
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
};

export default AdminDashboard;
