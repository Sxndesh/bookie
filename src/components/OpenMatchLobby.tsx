import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Calendar, Clock, MapPin, UserPlus, Users } from 'lucide-react';
import { SPORT_TYPES, type OpenMatchPublic } from '../../shared/contracts';

interface OpenMatchLobbyProps {
  matches: OpenMatchPublic[];
  isLoading: boolean;
  onJoinMatch: (bookingId: string) => Promise<void>;
}

export const OpenMatchLobby: React.FC<OpenMatchLobbyProps> = ({
  matches,
  isLoading,
  onJoinMatch,
}) => {
  const { t } = useTranslation();
  const [sportFilter, setSportFilter] = useState<string>('All');
  const [joiningId, setJoiningId] = useState<string | null>(null);

  const visibleMatches =
    sportFilter === 'All'
      ? matches
      : matches.filter((m) => m.sport.toLowerCase() === sportFilter.toLowerCase());

  const handleJoin = async (bookingId: string) => {
    setJoiningId(bookingId);
    try {
      await onJoinMatch(bookingId);
    } finally {
      setJoiningId(null);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-[#111827]">
          {t('openMatchTitle')}
        </h1>
        <p className="text-sm text-[#6B7280] mt-1">{t('openMatchSub')}</p>
      </div>

      {/* Sport Filter Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {['All', ...SPORT_TYPES].map((sport) => (
          <button
            key={sport}
            type="button"
            onClick={() => setSportFilter(sport)}
            className={`px-4 py-2 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              sportFilter === sport
                ? 'bg-[#DC354B] text-white border-[#DC354B]'
                : 'bg-white text-[#374151] border-[#E5E7EB] hover:bg-[#F9FAFB]'
            }`}
          >
            {sport === 'All' ? t('allSports') : sport}
          </button>
        ))}
      </div>

      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-52 rounded-2xl skeleton-shimmer" />
          ))}
        </div>
      ) : visibleMatches.length === 0 ? (
        <div className="rounded-2xl bg-white border border-[#EEEEEE] p-12 text-center">
          <Users className="w-8 h-8 text-[#9CA3AF] mx-auto mb-2" />
          <p className="font-display text-base font-bold text-[#1F2937]">
            No open matches listed right now
          </p>
          <p className="text-xs text-[#6B7280] mt-1">
            Book any ground and toggle &ldquo;List as Open Match&rdquo; at checkout to invite neighbors!
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {visibleMatches.map((m) => {
            const pct = Math.min(100, Math.round((m.currentPlayers / m.maxPlayers) * 100));
            return (
              <article
                key={m.bookingId}
                className="rounded-2xl bg-white border border-[#EEEEEE] p-5 flex flex-col justify-between gap-4 hover:shadow-md transition-shadow"
              >
                <div>
                  <div className="flex items-center justify-between text-xs text-[#6B7280] mb-1.5">
                    <span className="font-semibold text-[#DC354B]">{m.sport}</span>
                    <span className="tabular-nums font-semibold text-[#2E7D5B]">
                      {m.costPerPlayer === 0 ? '₹0 Free' : `₹${m.costPerPlayer} / player`}
                    </span>
                  </div>
                  <h2 className="font-display text-base font-bold text-[#111827]">
                    {m.groundName}
                  </h2>
                  <p className="text-xs text-[#6B7280] mt-1 flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 shrink-0 text-[#9CA3AF]" />
                    <span>{m.groundArea}</span>
                  </p>

                  <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-[#374151] tabular-nums">
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5 text-[#6B7280]" />
                      {m.dateIST}
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono">
                      <Clock className="w-3.5 h-3.5 text-[#6B7280]" />
                      {m.startTime}–{m.endTime} IST
                    </span>
                  </div>
                </div>

                <div className="space-y-3 pt-3 border-t border-[#F3F4F6]">
                  <div>
                    <div className="flex items-center justify-between text-xs mb-1">
                      <span className="text-[#4B5563]">
                        Hosted by <strong className="text-[#111827]">{m.hostFirstName}</strong>
                      </span>
                      <span className="font-mono tabular-nums text-[#6B7280]">
                        {m.currentPlayers}/{m.maxPlayers} · {t('spotsLeft', { count: m.spotsLeft })}
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-[#E5E7EB] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#2E7D5B]"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={m.hasJoined || m.status === 'full' || joiningId === m.bookingId}
                    onClick={() => handleJoin(m.bookingId)}
                    className={`w-full inline-flex items-center justify-center gap-1.5 rounded-xl py-2.5 px-4 text-xs font-semibold transition-colors ${
                      m.hasJoined
                        ? 'bg-[#ECFDF5] text-[#2E7D5B] border border-[#A7F3D0] cursor-default'
                        : m.status === 'full'
                          ? 'bg-[#E5E7EB] text-[#6B7280] cursor-not-allowed'
                          : 'bg-[#DC354B] hover:bg-[#C42D41] text-white cursor-pointer'
                    }`}
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>
                      {joiningId === m.bookingId
                        ? 'Joining...'
                        : m.hasJoined
                          ? t('joinedMatch')
                          : m.status === 'full'
                            ? t('matchFull')
                            : t('joinMatch')}
                    </span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
