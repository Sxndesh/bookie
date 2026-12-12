import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Banknote, CheckCircle2, Users, X } from 'lucide-react';
import {
  computeBookingPricing,
  type Booking,
  type Ground,
  type GroundSlot,
  type SportType,
  type UserProfile,
} from '../../shared/contracts';
import { bookieApi } from '../lib/api';
import { isTurnstileClientEnabled, TurnstileWidget } from './TurnstileWidget';

interface CheckoutModalProps {
  ground: Ground;
  dateIST: string;
  sport: SportType;
  selectedSlots: GroundSlot[];
  user: UserProfile;
  onClose: () => void;
  onConfirmed: (booking: Booking, emailSent?: boolean) => void;
}

export const CheckoutModal: React.FC<CheckoutModalProps> = ({
  ground,
  dateIST,
  sport,
  selectedSlots,
  onClose,
  onConfirmed,
}) => {
  const { t } = useTranslation();
  const [isOpenMatch, setIsOpenMatch] = useState(false);
  const [maxPlayers, setMaxPlayers] = useState(8);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string>('');

  const previewPricing = computeBookingPricing(
    ground.pricePerHour,
    selectedSlots.length,
    isOpenMatch ? maxPlayers : 1
  );

  const isFree = previewPricing.amountInRupees === 0;

  const handleConfirmCashBooking = async () => {
    setError(null);
    if (isTurnstileClientEnabled && !turnstileToken) {
      setError('Please complete the human verification check before confirming your booking.');
      return;
    }
    setBusy(true);
    try {
      const res = await bookieApi.holdBooking({
        groundId: ground.id,
        dateIST,
        slotIds: selectedSlots.map((s) => s.id),
        sport,
        isOpenMatch,
        maxPlayers,
        paymentMode: isFree ? 'free' : 'cash',
        ...(turnstileToken ? { turnstileToken } : {}),
      });
      onConfirmed(res.booking, res.emailSent);
    } catch (err) {
      setError((err as Error).message || 'Could not confirm booking.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="checkout-title"
      className="fixed inset-0 z-[75] flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
    >
      <div className="w-full max-w-lg rounded-2xl bg-white border border-[#EEEEEE] shadow-2xl overflow-hidden my-auto">
        <div className="px-6 py-4 border-b border-[#EEEEEE] flex items-center justify-between">
          <div>
            <h2 id="checkout-title" className="font-display text-lg font-bold text-[#111827]">
              Booking Summary
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5">
              {ground.name} · {dateIST}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close checkout"
            className="p-1.5 rounded-lg text-[#6B7280] hover:bg-[#F2F5F9] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {error && (
            <div
              role="alert"
              className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-2.5 text-xs text-[#B91C1C]"
            >
              {error}
            </div>
          )}

          {/* Details */}
          <div className="rounded-xl bg-[#F8FAFC] border border-[#EEEEEE] p-4 space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-[#6B7280]">Sport</span>
              <span className="font-semibold text-[#111827]">{sport}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#6B7280]">Slots (IST)</span>
              <span className="font-mono text-xs font-semibold text-[#111827] tabular-nums">
                {selectedSlots.map((s) => `${s.startTime}–${s.endTime}`).join(', ')}
              </span>
            </div>
            <div className="flex justify-between pt-2 border-t border-[#E5E7EB]">
              <span className="font-semibold text-[#111827]">Total Payable at Ground</span>
              <span className="font-display text-base font-extrabold tabular-nums text-[#111827]">
                {isFree ? '₹0 (Free Community)' : `₹${previewPricing.amountInRupees}`}
              </span>
            </div>
          </div>

          {/* Payment Mode: Cash ONLY */}
          <div className="space-y-2">
            <p className="text-xs font-semibold text-[#374151] uppercase tracking-wider">
              Payment Mode
            </p>
            <div className="rounded-xl border-2 border-[#2E7D5B] bg-[#ECFDF5]/60 p-4 flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-[#2E7D5B] text-white flex items-center justify-center shrink-0">
                <Banknote className="w-5 h-5" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display text-sm font-bold text-[#111827]">
                    Cash — Pay Directly at Ground
                  </span>
                  <CheckCircle2 className="w-4 h-4 text-[#2E7D5B] shrink-0" />
                </div>
                <p className="text-xs text-[#4B5563] mt-1 leading-relaxed">
                  {isFree
                    ? 'This is a free community sports ground (₹0). Show your Gate PIN at arrival.'
                    : `No online prepayment needed. Visit ${ground.name} and pay ₹${previewPricing.amountInRupees} in cash directly at the ground counter before playing.`}
                </p>
              </div>
            </div>
          </div>

          {/* Open Match / Find Players Toggle */}
          <div className="rounded-xl border border-[#E5E7EB] p-4 space-y-3">
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={isOpenMatch}
                onChange={(e) => setIsOpenMatch(e.target.checked)}
                className="mt-1 h-4 w-4 accent-[#DC354B] rounded"
              />
              <div className="flex-1">
                <span className="text-sm font-semibold text-[#111827] flex items-center gap-1.5">
                  <Users className="w-4 h-4 text-[#DC354B]" />
                  <span>{t('openMatchToggle')}</span>
                </span>
                <p className="text-xs text-[#6B7280] mt-0.5">
                  Publish a privacy-safe match card in the Open Match Lobby so local players can join and split cash costs.
                </p>
              </div>
            </label>

            {isOpenMatch && (
              <div className="pt-2 border-t border-[#F3F4F6] flex items-center justify-between gap-4">
                <label htmlFor="max-players" className="text-xs font-medium text-[#374151]">
                  {t('maxPlayersLabel')}
                </label>
                <div className="flex items-center gap-3">
                  <select
                    id="max-players"
                    value={maxPlayers}
                    onChange={(e) => setMaxPlayers(Number(e.target.value))}
                    className="rounded-lg border border-[#D1D5DB] bg-white px-2.5 py-1.5 text-xs font-mono font-semibold text-[#111827]"
                  >
                    {[4, 6, 8, 10, 12, 14, 16, 22].map((n) => (
                      <option key={n} value={n}>
                        {n} players
                      </option>
                    ))}
                  </select>
                  <span className="text-xs font-semibold text-[#2E7D5B] tabular-nums">
                    {t('costSplitPreview')}: ₹{previewPricing.costPerPlayer} {t('perPlayer')}
                  </span>
                </div>
              </div>
            )}
          </div>

          <TurnstileWidget
            onVerify={(tok) => setTurnstileToken(tok)}
            onExpire={() => setTurnstileToken('')}
          />

          {/* Confirm CTA */}
          <button
            type="button"
            disabled={busy}
            onClick={handleConfirmCashBooking}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#DC354B] hover:bg-[#C42D41] text-white font-semibold text-sm py-3 px-4 transition-colors disabled:opacity-60 cursor-pointer"
          >
            <Banknote className="w-4 h-4" />
            <span>
              {busy
                ? 'Confirming booking...'
                : isFree
                  ? t('confirmFreeBooking')
                  : `Confirm Booking · Pay ₹${previewPricing.amountInRupees} Cash at Ground`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
