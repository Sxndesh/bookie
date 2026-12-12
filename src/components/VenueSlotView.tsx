import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  BellPlus,
  CloudRain,
  ExternalLink,
  MapPin,
  Sun,
  Wrench,
} from 'lucide-react';
import {
  buildGoogleMapsUrl,
  getRollingISTDates,
  isSlotInPastIST,
  localizeGroundName,
  type Ground,
  type GroundSlot,
  type SportType,
  type SupportedLang,
} from '../../shared/contracts';
import { bookieApi } from '../lib/api';
import { VenueImage } from './VenueImage';

interface VenueSlotViewProps {
  ground: Ground;
  lang: SupportedLang;
  onBack: () => void;
  onProceedCheckout: (payload: {
    ground: Ground;
    dateIST: string;
    sport: SportType;
    selectedSlots: GroundSlot[];
  }) => void;
  onJoinWaitlist: (groundId: string, slotId: string) => Promise<void>;
}

function formatDateChip(dateIST: string, idx: number): { day: string; num: string; mon: string } {
  const [y, m, d] = dateIST.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return {
    day: idx === 0 ? 'Today' : idx === 1 ? 'Tmrw' : weekdays[dt.getUTCDay()],
    num: String(d).padStart(2, '0'),
    mon: months[m - 1],
  };
}

export const VenueSlotView: React.FC<VenueSlotViewProps> = ({
  ground,
  lang,
  onBack,
  onProceedCheckout,
  onJoinWaitlist,
}) => {
  const { t } = useTranslation();
  const rollingDates = useMemo(() => getRollingISTDates(7), []);
  const [selectedDate, setSelectedDate] = useState<string>(rollingDates[0]);
  const [selectedSport, setSelectedSport] = useState<SportType>(ground.sportTypes[0]);
  const [selectedSlotIds, setSelectedSlotIds] = useState<string[]>([]);
  const [waitlistBusyId, setWaitlistBusyId] = useState<string | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ['slots', ground.id, selectedDate],
    queryFn: () => bookieApi.getGroundSlots(ground.id, selectedDate),
    staleTime: 15_000,
  });

  const activeGround = data?.ground || ground;
  const slots = data?.slots || [];
  const weather = data?.weather;
  const localizedName = localizeGroundName(activeGround, lang);

  // Prune any selected slot that became booked, held, or maintenance after a refresh
  useEffect(() => {
    if (!slots.length) return;
    setSelectedSlotIds((prev) => {
      if (prev.length === 0) return prev;
      const availableSet = new Set(
        slots
          .filter((s) => s.status === 'available' && !isSlotInPastIST(s.dateIST, s.startTime))
          .map((s) => s.id)
      );
      const next = prev.filter((id) => availableSet.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [slots]);

  const toggleSlot = (slot: GroundSlot) => {
    if (slot.status !== 'available' || isSlotInPastIST(slot.dateIST, slot.startTime)) return;
    setSelectedSlotIds((prev) => {
      if (prev.includes(slot.id)) {
        return prev.filter((id) => id !== slot.id);
      }
      if (prev.length >= 3) return prev;
      return [...prev, slot.id];
    });
  };

  const handleDateChange = (dateIST: string) => {
    setSelectedDate(dateIST);
    setSelectedSlotIds([]);
  };

  const handleWaitlist = async (slotId: string) => {
    setWaitlistBusyId(slotId);
    try {
      await onJoinWaitlist(activeGround.id, slotId);
    } finally {
      setWaitlistBusyId(null);
    }
  };

  const selectedSlotObjects = useMemo(
    () => slots.filter((s) => selectedSlotIds.includes(s.id)).sort((a, b) => a.hour - b.hour),
    [slots, selectedSlotIds]
  );

  const totalPrice = activeGround.pricePerHour * selectedSlotObjects.length;

  const sections: Array<{ key: 'morning' | 'afternoon' | 'evening'; title: string }> = [
    { key: 'morning', title: `${t('morning')} (06:00 – 11:00)` },
    { key: 'afternoon', title: `${t('afternoon')} (12:00 – 16:00)` },
    { key: 'evening', title: `${t('evening')} (17:00 – 21:00)` },
  ];

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-5 pb-28 space-y-6">
      {/* Back Breadcrumb */}
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#4B5563] hover:text-[#DC354B] transition-colors cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>{t('backToGrounds')}</span>
      </button>

      {/* Venue Header Split */}
      <section className="rounded-2xl bg-white border border-[#EEEEEE] overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch">
        <div className="lg:col-span-5">
          <VenueImage
            src={activeGround.imageUrl}
            alt={localizedName}
            sport={activeGround.sportTypes[0]}
            className="lg:h-full"
          />
        </div>
        <div className="lg:col-span-7 p-5 sm:p-6 flex flex-col justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#6B7280] mb-1.5">
              <span>{activeGround.area} · {activeGround.city}</span>
              <span className="font-semibold text-[#2E7D5B] tabular-nums">
                {activeGround.isFreeCommunity || activeGround.pricePerHour === 0
                  ? t('freeCommunity')
                  : `₹${activeGround.pricePerHour} ${t('perHour')}`}
              </span>
            </div>
            <h1 className="font-display text-2xl font-extrabold text-[#111827]">
              {localizedName}
            </h1>
            <p className="text-xs text-[#6B7280] mt-1.5 flex items-start gap-1.5">
              <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#DC354B]" />
              <span>{activeGround.address}</span>
            </p>
            <p className="text-xs text-[#4B5563] mt-3">
              {activeGround.amenities.join(' · ')}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#F3F4F6]">
            {/* Sport selector */}
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-[#6B7280]">{t('selectSport')}:</span>
              <div className="flex items-center gap-1.5">
                {activeGround.sportTypes.map((sp) => (
                  <button
                    key={sp}
                    type="button"
                    onClick={() => setSelectedSport(sp)}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                      selectedSport === sp
                        ? 'bg-[#DC354B] text-white border-[#DC354B]'
                        : 'bg-white text-[#374151] border-[#E5E7EB] hover:bg-[#F9FAFB]'
                    }`}
                  >
                    {sp}
                  </button>
                ))}
              </div>
            </div>

            <a
              href={buildGoogleMapsUrl(
                activeGround.coordinates.lat,
                activeGround.coordinates.lng
              )}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#DC354B] hover:underline"
            >
              <span>{t('openInMaps')}</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      </section>

      {/* 7-Day Horizontal IST Date Strip + Open-Meteo Rain Probability */}
      <section className="rounded-2xl bg-white border border-[#EEEEEE] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="font-display text-sm font-bold text-[#111827]">{t('selectDate')}</h2>
          {weather && (
            <div className="inline-flex items-center gap-2 text-xs text-[#374151] bg-[#F8FAFC] border border-[#E5E7EB] rounded-lg px-3 py-1.5">
              {weather.rainProbabilityMax >= 35 ? (
                <CloudRain className="w-4 h-4 text-[#1D4ED8] shrink-0" />
              ) : (
                <Sun className="w-4 h-4 text-[#D97706] shrink-0" />
              )}
              <span className="font-semibold tabular-nums">
                {weather.rainProbabilityMax}% rain chance
              </span>
              <span className="hidden md:inline text-[#6B7280]">· {weather.summary}</span>
            </div>
          )}
        </div>

        <div className="grid grid-cols-7 gap-2 overflow-x-auto">
          {rollingDates.map((dateIST, idx) => {
            const chip = formatDateChip(dateIST, idx);
            const active = selectedDate === dateIST;
            return (
              <button
                key={dateIST}
                type="button"
                onClick={() => handleDateChange(dateIST)}
                className={`flex flex-col items-center justify-center rounded-xl border py-2.5 px-2 transition-colors cursor-pointer min-w-[66px] ${
                  active
                    ? 'bg-[#DC354B] border-[#DC354B] text-white'
                    : 'bg-white border-[#E5E7EB] text-[#374151] hover:bg-[#F9FAFB]'
                }`}
              >
                <span className={`text-[11px] font-medium ${active ? 'text-white/90' : 'text-[#6B7280]'}`}>
                  {chip.day}
                </span>
                <span className="font-display text-base font-bold tabular-nums leading-tight mt-0.5">
                  {chip.num}
                </span>
                <span className={`text-[10px] ${active ? 'text-white/85' : 'text-[#9CA3AF]'}`}>
                  {chip.mon}
                </span>
              </button>
            );
          })}
        </div>

        {/* Status Legend (Color + Text for Color-Blind Accessibility) */}
        <div className="flex flex-wrap items-center gap-4 text-xs pt-2 border-t border-[#F3F4F6]">
          <span className="inline-flex items-center gap-1.5 text-[#2E7D5B] font-medium">
            <span className="w-3 h-3 rounded bg-[#ECFDF5] border border-[#2E7D5B]" />
            {t('available')}
          </span>
          <span className="inline-flex items-center gap-1.5 text-[#B45309] font-medium">
            <span className="w-3 h-3 rounded bg-[#FEF3C7] border border-[#B45309]" />
            {t('held')}
          </span>
          <span className="inline-flex items-center gap-1.5 text-[#6B7280] font-medium">
            <span className="w-3 h-3 rounded bg-[#E5E7EB] border border-[#9CA3AF]" />
            {t('booked')} / {t('maintenance')}
          </span>
          <span className="inline-flex items-center gap-1.5 text-[#DC354B] font-medium">
            <span className="w-3 h-3 rounded bg-[#DC354B]" />
            Selected (max 3 hrs)
          </span>
        </div>
      </section>

      {/* Morning / Afternoon / Evening Slot Sections */}
      {error ? (
        <div role="alert" className="rounded-2xl bg-white border border-[#FECACA] p-6 text-sm text-[#B91C1C]">
          Could not load slots for {selectedDate}. Please try again.
        </div>
      ) : isLoading ? (
        <div className="rounded-2xl bg-white border border-[#EEEEEE] p-6 space-y-4">
          {[1, 2, 3].map((row) => (
            <div key={row} className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2.5">
              {[1, 2, 3, 4, 5, 6].map((col) => (
                <div key={col} className="h-16 rounded-xl skeleton-shimmer" />
              ))}
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-4">
          {sections.map((section) => {
            const periodSlots = slots.filter((s) => s.period === section.key);
            if (periodSlots.length === 0) return null;

            return (
              <section
                key={section.key}
                className="rounded-2xl bg-white border border-[#EEEEEE] p-5"
              >
                <h3 className="font-display text-sm font-bold text-[#1F2937] mb-3">
                  {section.title}
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-6 gap-2.5">
                  {periodSlots.map((slot) => {
                    const isPast = isSlotInPastIST(slot.dateIST, slot.startTime);
                    const isSelected = selectedSlotIds.includes(slot.id);
                    const rainProb = weather?.hourlyRainProbability?.[slot.startTime];

                    let slotClasses =
                      'bg-[#ECFDF5] border-[#A7F3D0] text-[#2E7D5B] hover:border-[#2E7D5B]';
                    let statusLabel = t('available');

                    if (isSelected) {
                      slotClasses = 'bg-[#DC354B] border-[#DC354B] text-white shadow-xs';
                      statusLabel = 'Selected';
                    } else if (isPast) {
                      slotClasses = 'bg-[#F3F4F6] border-[#E5E7EB] text-[#9CA3AF] cursor-not-allowed';
                      statusLabel = 'Ended';
                    } else if (slot.status === 'held') {
                      slotClasses = 'bg-[#FEF3C7] border-[#FCD34D] text-[#B45309] cursor-not-allowed';
                      statusLabel = t('held');
                    } else if (slot.status === 'booked') {
                      slotClasses = 'bg-[#E5E7EB] border-[#D1D5DB] text-[#6B7280]';
                      statusLabel = t('booked');
                    } else if (slot.status === 'maintenance') {
                      slotClasses = 'bg-[#E5E7EB] border-[#D1D5DB] text-[#6B7280] cursor-not-allowed';
                      statusLabel = t('maintenance');
                    }

                    const priorityLabel =
                      slot.priority === 'under18_free'
                        ? t('under18Free')
                        : slot.priority === 'women_priority'
                          ? t('womenPriority')
                          : null;

                    return (
                      <div
                        key={slot.id}
                        className={`rounded-xl border p-2.5 flex flex-col justify-between transition-colors ${slotClasses}`}
                      >
                        <button
                          type="button"
                          disabled={isPast || slot.status !== 'available'}
                          onClick={() => toggleSlot(slot)}
                          aria-pressed={isSelected}
                          aria-label={`${slot.startTime} to ${slot.endTime} ${statusLabel}`}
                          className={`text-left w-full focus:outline-none ${
                            !isPast && slot.status === 'available' ? 'cursor-pointer' : 'cursor-not-allowed'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-mono text-sm font-bold tabular-nums">
                              {slot.startTime}
                            </span>
                            {rainProb !== undefined && rainProb >= 30 && !isPast && (
                              <span
                                className={`text-[10px] font-mono tabular-nums ${
                                  isSelected ? 'text-white/90' : 'text-[#1D4ED8]'
                                }`}
                              >
                                {rainProb}%
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] font-medium mt-0.5 flex items-center gap-1">
                            {slot.status === 'maintenance' && <Wrench className="w-3 h-3" />}
                            <span>{statusLabel}</span>
                          </div>
                          {priorityLabel && (
                            <div
                              className={`text-[10px] font-semibold mt-1 truncate ${
                                isSelected ? 'text-white/95' : 'text-[#4B5563]'
                              }`}
                            >
                              {priorityLabel}
                            </div>
                          )}
                        </button>

                        {/* 1-tap Waitlist on booked slots */}
                        {!isPast && slot.status === 'booked' && (
                          <button
                            type="button"
                            disabled={waitlistBusyId === slot.id}
                            onClick={() => handleWaitlist(slot.id)}
                            className="mt-2 w-full inline-flex items-center justify-center gap-1 rounded-md bg-white border border-[#D1D5DB] hover:border-[#DC354B] hover:text-[#DC354B] text-[#374151] py-1 px-1.5 text-[11px] font-semibold transition-colors cursor-pointer"
                          >
                            <BellPlus className="w-3 h-3" />
                            <span>
                              {waitlistBusyId === slot.id
                                ? '...'
                                : `${t('joinWaitlist')}${slot.waitlistCount > 0 ? ` (${slot.waitlistCount})` : ''}`}
                            </span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Sticky Bottom Booking Summary Bar */}
      {selectedSlotObjects.length > 0 && (
        <div className="fixed bottom-0 inset-x-0 z-30 bg-white border-t border-[#E5E7EB] shadow-lg">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3.5 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-xs text-[#6B7280] tabular-nums truncate">
                {selectedDate} · {selectedSlotObjects.map((s) => s.startTime).join(', ')} IST ·{' '}
                {selectedSport}
              </p>
              <p className="font-display text-base font-bold text-[#111827] tabular-nums">
                {selectedSlotObjects.length} {t('slotsSelected')} ·{' '}
                <span className={totalPrice === 0 ? 'text-[#2E7D5B]' : 'text-[#111827]'}>
                  {totalPrice === 0 ? '₹0 Free' : `₹${totalPrice}`}
                </span>
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                onProceedCheckout({
                  ground: activeGround,
                  dateIST: selectedDate,
                  sport: selectedSport,
                  selectedSlots: selectedSlotObjects,
                })
              }
              className="rounded-xl bg-[#DC354B] hover:bg-[#C42D41] text-white font-semibold text-sm px-5 py-2.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {t('proceedToBook')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
