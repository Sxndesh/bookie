import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  BadgeCheck,
  Calendar,
  ChevronRight,
  Globe,
  HelpCircle,
  LogOut,
  Mail,
  QrCode,
  Shield,
  X,
  XCircle,
} from 'lucide-react';
import {
  canCancelBooking,
  getFirstName,
  INDIAN_LANGUAGES,
  type Booking,
  type SupportedLang,
  type UserProfile,
} from '../../shared/contracts';

interface CustomerDrawerProps {
  open: boolean;
  onClose: () => void;
  user: UserProfile;
  isAdmin: boolean;
  dailyFreeHoursUsed: number;
  dailyFreeHoursLimit: number;
  bookings: Booking[];
  isLoadingBookings: boolean;
  currentLang: SupportedLang;
  onOpenLanguageSidebar: () => void;
  onViewTicket: (booking: Booking) => void;
  onViewEmailPreview: (booking: Booking) => void;
  onCancelBooking: (booking: Booking) => void;
  cancellingId: string | null;
  onOpenReportIssue: () => void;
  onRequestAdminDashboard: () => void;
  onSignOut: () => void;
}

export const CustomerDrawer: React.FC<CustomerDrawerProps> = ({
  open,
  onClose,
  user,
  isAdmin,
  dailyFreeHoursUsed,
  dailyFreeHoursLimit,
  bookings,
  isLoadingBookings,
  currentLang,
  onOpenLanguageSidebar,
  onViewTicket,
  onViewEmailPreview,
  onCancelBooking,
  cancellingId,
  onOpenReportIssue,
  onRequestAdminDashboard,
  onSignOut,
}) => {
  const { t } = useTranslation();
  const quotaPercent = Math.min(100, Math.round((dailyFreeHoursUsed / dailyFreeHoursLimit) * 100));
  const activeLangMeta = INDIAN_LANGUAGES.find((l) => l.code === currentLang) || INDIAN_LANGUAGES[0];

  return (
    <>
      {/* Backdrop */}
      <div
        aria-hidden={!open}
        onClick={onClose}
        className={`fixed inset-0 z-50 bg-black/40 transition-opacity duration-200 ${
          open ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      />

      {/* Right-Side GPU-Accelerated Slidebar Drawer */}
      <aside
        aria-label="Menu, profile and bookings"
        aria-hidden={!open}
        className={`fixed top-0 right-0 z-[60] h-full w-full max-w-[400px] bg-white border-l border-[#EEEEEE] flex flex-col transition-all duration-250 ease-out will-change-transform ${
          open
            ? 'translate-x-0 shadow-2xl visible pointer-events-auto'
            : 'translate-x-full shadow-none invisible pointer-events-none'
        }`}
      >
        {/* Header */}
        <div className="px-6 py-5 border-b border-[#EEEEEE] flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="font-display text-lg font-bold text-[#111827] truncate">
                {t('heyUser', { name: getFirstName(user.fullName || user.email || user.phone) })}
              </h2>
              <BadgeCheck
                className="w-4 h-4 text-[#2E7D5B] shrink-0"
                aria-label={t('verifiedMember')}
              />
            </div>
            <p className="text-xs text-[#6B7280] mt-0.5 truncate">
              {user.email || (user.phone ? `+91 ${user.phone}` : 'Signed in')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close menu slidebar"
            className="p-1.5 rounded-lg text-[#6B7280] hover:bg-[#F2F5F9] hover:text-[#111827] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Fair-Play Daily Quota Progress Bar */}
          <section aria-label={t('fairPlayQuota')}>
            <div className="flex items-center justify-between text-xs mb-1.5">
              <span className="font-semibold text-[#374151]">{t('fairPlayQuota')}</span>
              <span className="font-mono tabular-nums text-[#6B7280]">
                {t('quotaUsed', { used: dailyFreeHoursUsed, limit: dailyFreeHoursLimit })}
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-[#E5E7EB] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  dailyFreeHoursUsed >= dailyFreeHoursLimit ? 'bg-[#B45309]' : 'bg-[#2E7D5B]'
                }`}
                style={{ width: `${quotaPercent}%` }}
              />
            </div>
            <p className="text-[11px] text-[#6B7280] mt-1.5">
              Free public grounds reserve up to 2 hours/day per player so everyone gets a turn.
            </p>
          </section>

          {/* Language Slidebar Quick Launcher */}
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenLanguageSidebar();
            }}
            className="w-full flex items-center justify-between gap-3 rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] hover:bg-[#F1F5F9] px-3.5 py-2.5 transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-2.5 text-xs font-semibold text-[#374151]">
              <Globe className="w-4 h-4 text-[#DC354B]" />
              <span>{t('chooseLanguage')}</span>
            </span>
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#DC354B]">
              <span>{activeLangMeta.nativeLabel}</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </span>
          </button>

          {/* My Bookings */}
          <section aria-label={t('myBookings')}>
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-display text-sm font-bold text-[#111827] flex items-center gap-1.5">
                <Calendar className="w-4 h-4 text-[#DC354B]" />
                <span>{t('myBookings')}</span>
              </h3>
              <span className="text-xs font-mono tabular-nums text-[#6B7280]">
                {bookings.length}
              </span>
            </div>

            {isLoadingBookings ? (
              <div className="space-y-3">
                {[1, 2].map((i) => (
                  <div key={i} className="h-28 rounded-xl skeleton-shimmer" />
                ))}
              </div>
            ) : bookings.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#D1D5DB] bg-[#F9FAFB] p-5 text-center">
                <p className="text-xs text-[#6B7280]">{t('noBookingsYet')}</p>
              </div>
            ) : (
              <div className="space-y-3">
                {bookings.map((b) => {
                  const cancelCheck = canCancelBooking(b);
                  const statusTone =
                    b.status === 'confirmed' || b.status === 'checked_in'
                      ? 'text-[#2E7D5B]'
                      : b.status === 'held'
                        ? 'text-[#B45309]'
                        : b.status === 'refund_required'
                          ? 'text-[#DC354B]'
                          : 'text-[#6B7280]';

                  return (
                    <article
                      key={b.id}
                      className="rounded-xl border border-[#EEEEEE] bg-[#FAFBFC] p-3.5 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h4 className="font-display text-sm font-semibold text-[#111827] truncate">
                            {b.groundName}
                          </h4>
                          <p className="text-xs text-[#6B7280] tabular-nums mt-0.5">
                            {b.sport} · {b.dateIST} · {b.startTime}–{b.endTime} IST
                          </p>
                        </div>
                        <span className={`text-[11px] font-semibold capitalize shrink-0 ${statusTone}`}>
                          {b.status.replace('_', ' ')}
                        </span>
                      </div>

                      <div className="flex items-center justify-between text-xs pt-1 border-t border-[#EEEEEE]">
                        <span className="text-[#4B5563] tabular-nums">
                          {b.amountInRupees === 0
                            ? '₹0 Free'
                            : `₹${b.amountInRupees} · Cash at Ground`}
                        </span>
                        {b.checkinPin && (b.status === 'confirmed' || b.status === 'checked_in') && (
                          <span className="font-mono font-bold text-[#DC354B] tracking-wider">
                            PIN {b.checkinPin}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {(b.status === 'confirmed' || b.status === 'checked_in') && (
                          <>
                            <button
                              type="button"
                              onClick={() => onViewTicket(b)}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#DC354B] hover:bg-[#C42D41] text-white px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer"
                            >
                              <QrCode className="w-3.5 h-3.5" />
                              <span>{t('viewTicket')}</span>
                            </button>
                            {b.emailHtmlPreview && (
                              <button
                                type="button"
                                onClick={() => onViewEmailPreview(b)}
                                className="inline-flex items-center gap-1 rounded-lg border border-[#D1D5DB] bg-white hover:bg-[#F3F4F6] text-[#374151] px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer"
                              >
                                <Mail className="w-3.5 h-3.5" />
                                <span>{t('emailPreview')}</span>
                              </button>
                            )}
                          </>
                        )}

                        {b.status !== 'cancelled' && b.status !== 'checked_in' && (
                          <button
                            type="button"
                            disabled={!cancelCheck.allowed || cancellingId === b.id}
                            title={cancelCheck.reason || 'Cancel booking'}
                            onClick={() => onCancelBooking(b)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#FECACA] bg-white hover:bg-[#FEF2F2] text-[#B91C1C] px-2.5 py-1.5 text-xs font-medium transition-colors disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer ml-auto"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>{cancellingId === b.id ? '...' : t('cancelBooking')}</span>
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Footer Actions — Admin Dashboard always available inside 3-line slidebar */}
        <div className="p-4 border-t border-[#EEEEEE] bg-[#FAFBFC] space-y-2">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenReportIssue();
            }}
            className="w-full flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-xs font-semibold text-[#374151] hover:bg-[#EEF2F6] transition-colors cursor-pointer"
          >
            <HelpCircle className="w-4 h-4 text-[#6B7280]" />
            <span>{t('reportIssue')}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onClose();
              onRequestAdminDashboard();
            }}
            className="w-full flex items-center justify-between gap-2.5 rounded-xl px-3.5 py-2.5 text-xs font-semibold text-[#1F2937] bg-[#EEF2F6] hover:bg-[#E2E8F0] transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-2.5">
              <Shield className="w-4 h-4 text-[#DC354B]" />
              <span>{t('adminDashboard')}</span>
            </span>
            <span className="text-[11px] font-medium text-[#6B7280]">
              {isAdmin ? 'Unlocked' : 'Login'}
            </span>
          </button>

          <button
            type="button"
            onClick={onSignOut}
            className="w-full flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2] transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>{t('signOut')}</span>
          </button>
        </div>
      </aside>
    </>
  );
};
