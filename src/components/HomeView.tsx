import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  ChevronRight,
  ExternalLink,
  Map as MapIcon,
  MapPin,
  Search,
  Star,
} from 'lucide-react';
import {
  buildGoogleMapsUrl,
  getTodayIST,
  localizeGroundName,
  SPORT_TYPES,
  type ConditionPulseStatus,
  type Ground,
  type SupportedLang,
} from '../../shared/contracts';
import { bookieApi } from '../lib/api';
import { NearbyGroundsMap } from './NearbyGroundsMap';
import { VenueImage } from './VenueImage';

interface HomeViewProps {
  grounds: Ground[];
  isLoading: boolean;
  isSearchingPlaces: boolean;
  error: string | null;
  selectedSport: string;
  onSelectSport: (sport: string) => void;
  searchQuery: string;
  onSearchChange: (val: string) => void;
  userCoords: { lat: number; lng: number };
  lang: SupportedLang;
  selectingGroundId: string | null;
  onSelectGround: (ground: Ground) => void;
  onUpdateCondition: (groundId: string, status: ConditionPulseStatus) => Promise<void>;
}

const CONDITION_META: Record<
  ConditionPulseStatus,
  { labelKey: string; toneClass: string }
> = {
  playable: { labelKey: 'conditionPlayable', toneClass: 'text-[#2E7D5B]' },
  muddy: { labelKey: 'conditionMuddy', toneClass: 'text-[#B45309]' },
  lights_off: { labelKey: 'conditionLightsOff', toneClass: 'text-[#DC354B]' },
};

export const HomeView: React.FC<HomeViewProps> = ({
  grounds,
  isLoading,
  isSearchingPlaces,
  error,
  selectedSport,
  onSelectSport,
  searchQuery,
  onSearchChange,
  userCoords,
  lang,
  selectingGroundId,
  onSelectGround,
  onUpdateCondition,
}) => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [showMap, setShowMap] = useState(true);
  const [pulseMenuGroundId, setPulseMenuGroundId] = useState<string | null>(null);
  const [updatingGroundId, setUpdatingGroundId] = useState<string | null>(null);

  const prefetchSlots = (ground: Ground) => {
    if (ground.source === 'google_places') return;
    const today = getTodayIST();
    void queryClient.prefetchQuery({
      queryKey: ['slots', ground.id, today],
      queryFn: () => bookieApi.getGroundSlots(ground.id, today),
      staleTime: 15_000,
    });
  };

  const handlePulseClick = async (groundId: string, status: ConditionPulseStatus) => {
    setUpdatingGroundId(groundId);
    try {
      await onUpdateCondition(groundId, status);
      setPulseMenuGroundId(null);
    } finally {
      setUpdatingGroundId(null);
    }
  };

  const isActiveSearch = searchQuery.trim().length >= 2;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      {/* Hero Heading & Map Toggle */}
      <section className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-[#111827] text-balance">
            {isActiveSearch
              ? `Results for "${searchQuery.trim()}"`
              : t('heroHeading')}
          </h1>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowMap((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              showMap
                ? 'border-[#DC354B] bg-[#FEF2F2] text-[#DC354B]'
                : 'border-[#E5E7EB] bg-white text-[#374151] hover:bg-[#F9FAFB]'
            }`}
          >
            <MapIcon className="w-3.5 h-3.5" />
            <span>{showMap ? 'Hide Map' : 'Show Map'}</span>
          </button>
        </div>

        {/* Mobile Search Bar */}
        <div className="sm:hidden relative w-full">
          <Search className="w-4 h-4 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            aria-label={t('searchPlaceholder')}
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={t('searchPlaceholder')}
            className="w-full rounded-lg border border-[#E5E7EB] bg-white pl-9 pr-3 py-2.5 text-sm text-[#1F2937] focus:outline-none focus:border-[#DC354B]"
          />
        </div>
      </section>

      {/* Interactive Sport Filter Bar */}
      <section aria-label="Filter by sport" className="flex items-center gap-2 overflow-x-auto pb-1">
        {['All', ...SPORT_TYPES].map((sport) => {
          const active = selectedSport === sport;
          return (
            <button
              key={sport}
              type="button"
              onClick={() => onSelectSport(sport)}
              className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer border ${
                active
                  ? 'bg-[#DC354B] text-white border-[#DC354B]'
                  : 'bg-white text-[#374151] border-[#E5E7EB] hover:border-[#D1D5DB] hover:bg-[#F9FAFB]'
              }`}
            >
              {sport === 'All' ? t('allSports') : sport}
            </button>
          );
        })}
      </section>

      {/* Interactive Live Google Map of Nearby Grounds / Searched Stadiums */}
      {showMap && grounds.length > 0 && (
        <NearbyGroundsMap
          grounds={grounds}
          userCoords={userCoords}
          onSelectGround={onSelectGround}
        />
      )}

      {/* Venue Grid */}
      {error ? (
        <div
          role="alert"
          className="rounded-2xl bg-white border border-[#FECACA] p-8 text-center"
        >
          <p className="text-sm font-semibold text-[#B91C1C]">{error}</p>
          <p className="text-xs text-[#6B7280] mt-1">
            Check your connection or refresh to load nearby grounds.
          </p>
        </div>
      ) : isLoading || (isSearchingPlaces && grounds.length === 0) ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {[1, 2, 3, 4].map((idx) => (
            <div
              key={idx}
              className="rounded-2xl bg-white border border-[#EEEEEE] overflow-hidden"
            >
              <div className="aspect-[16/9] skeleton-shimmer" />
              <div className="p-4 space-y-3">
                <div className="h-4 w-3/4 rounded skeleton-shimmer" />
                <div className="h-3 w-1/2 rounded skeleton-shimmer" />
                <div className="h-8 w-full rounded-lg skeleton-shimmer" />
              </div>
            </div>
          ))}
        </div>
      ) : grounds.length === 0 ? (
        <div className="rounded-2xl bg-white border border-[#EEEEEE] p-12 text-center">
          <p className="font-display text-base font-bold text-[#1F2937]">
            No matching grounds found
          </p>
          <p className="text-xs text-[#6B7280] mt-1">
            Try searching another stadium or city (e.g. &ldquo;Nehru Stadium&rdquo; or &ldquo;Chinnaswamy Stadium&rdquo;).
          </p>
          <button
            type="button"
            onClick={() => {
              onSelectSport('All');
              onSearchChange('');
            }}
            className="mt-4 inline-flex items-center rounded-lg bg-[#DC354B] text-white px-4 py-2 text-xs font-semibold hover:bg-[#C42D41] cursor-pointer"
          >
            Reset filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {grounds.map((ground) => {
            const localizedName = localizeGroundName(ground, lang);
            const pulseMeta =
              CONDITION_META[ground.latestConditionPulse.status] || CONDITION_META.playable;
            const pulseOpen = pulseMenuGroundId === ground.id;
            const isSelecting = selectingGroundId === ground.id;
            const mapsHref =
              ground.googleMapsUri ||
              buildGoogleMapsUrl(
                ground.coordinates.lat,
                ground.coordinates.lng,
                ground.placeId
              );

            return (
              <article
                key={ground.id}
                onMouseEnter={() => prefetchSlots(ground)}
                onFocus={() => prefetchSlots(ground)}
                className="group rounded-2xl bg-white border border-[#EEEEEE] overflow-hidden flex flex-col hover:shadow-md hover:-translate-y-0.5 transition-all duration-200"
              >
                <button
                  type="button"
                  disabled={isSelecting}
                  onClick={() => onSelectGround(ground)}
                  className="text-left focus:outline-none cursor-pointer"
                >
                  <VenueImage
                    src={ground.imageUrl}
                    alt={localizedName}
                    sport={ground.sportTypes[0]}
                  />
                </button>

                <div className="p-4 flex-1 flex flex-col">
                  {/* Quiet 1-line kicker metadata */}
                  <div className="flex items-center justify-between gap-2 text-xs text-[#6B7280] mb-1">
                    <span className="truncate">{ground.sportTypes.join(' · ')}</span>
                    <span className="inline-flex items-center gap-0.5 font-semibold text-[#111827] tabular-nums shrink-0">
                      <Star className="w-3 h-3 fill-[#F59E0B] text-[#F59E0B]" />
                      {ground.rating.toFixed(1)}
                    </span>
                  </div>

                  {/* Primary Title */}
                  <button
                    type="button"
                    disabled={isSelecting}
                    onClick={() => onSelectGround(ground)}
                    className="text-left font-display text-base font-bold text-[#111827] group-hover:text-[#DC354B] transition-colors line-clamp-1 cursor-pointer"
                  >
                    {localizedName}
                  </button>

                  {/* Location & Distance */}
                  <p className="text-xs text-[#6B7280] mt-1 flex items-center gap-1 truncate">
                    <MapPin className="w-3.5 h-3.5 shrink-0 text-[#9CA3AF]" />
                    <span className="truncate">
                      {ground.area}, {ground.city} · {ground.distanceKm.toFixed(1)} km
                    </span>
                  </p>

                  {/* Full address snippet + Maps link for discovered stadiums */}
                  <p className="text-[11px] text-[#6B7280] mt-1.5 line-clamp-1">
                    {ground.address}
                  </p>

                  {/* Live Condition Pulse / Maps Link */}
                  <div className="mt-3 pt-3 border-t border-[#F3F4F6]">
                    {ground.source === 'google_places' ? (
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-[#2E7D5B] flex items-center gap-1">
                          <Activity className="w-3.5 h-3.5 shrink-0" />
                          <span>Cash at Ground</span>
                        </span>
                        <a
                          href={mapsHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4B5563] hover:text-[#DC354B]"
                        >
                          <span>Maps</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className={`font-semibold flex items-center gap-1 ${pulseMeta.toneClass}`}>
                            <Activity className="w-3.5 h-3.5 shrink-0" />
                            <span>{t(pulseMeta.labelKey)}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => setPulseMenuGroundId(pulseOpen ? null : ground.id)}
                            className="text-[11px] font-medium text-[#4B5563] hover:text-[#DC354B] underline underline-offset-2 cursor-pointer"
                          >
                            {t('updatePulse')}
                          </button>
                        </div>

                        {pulseOpen && (
                          <div className="mt-2 grid grid-cols-3 gap-1.5">
                            {(['playable', 'muddy', 'lights_off'] as const).map((st) => (
                              <button
                                key={st}
                                type="button"
                                disabled={updatingGroundId === ground.id}
                                onClick={() => handlePulseClick(ground.id, st)}
                                className={`rounded-md border px-1.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                                  ground.latestConditionPulse.status === st
                                    ? 'border-[#DC354B] bg-[#FEF2F2] text-[#DC354B]'
                                    : 'border-[#E5E7EB] bg-[#F9FAFB] text-[#374151] hover:bg-white'
                                }`}
                              >
                                {t(CONDITION_META[st].labelKey)}
                              </button>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </div>

                  {/* Price & Book CTA baseline */}
                  <div className="mt-auto pt-3.5 flex items-center justify-between gap-2">
                    <div className="tabular-nums">
                      {ground.isFreeCommunity || ground.pricePerHour === 0 ? (
                        <span className="text-xs font-bold text-[#2E7D5B]">
                          {t('freeCommunity')}
                        </span>
                      ) : (
                        <span className="text-sm font-bold text-[#111827]">
                          ₹{ground.pricePerHour}
                          <span className="text-xs font-normal text-[#6B7280]">
                            {' '}
                            {t('perHour')} · Cash
                          </span>
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={isSelecting}
                      onClick={() => onSelectGround(ground)}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#DC354B] hover:bg-[#C42D41] text-white px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                    >
                      <span>{isSelecting ? 'Opening...' : t('bookNow')}</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
