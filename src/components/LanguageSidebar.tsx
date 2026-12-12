import React, { useMemo, useState } from 'react';
import { Check, Globe, Search, X } from 'lucide-react';
import { INDIAN_LANGUAGES, type SupportedLang } from '../../shared/contracts';

interface LanguageSidebarProps {
  open: boolean;
  onClose: () => void;
  currentLang: SupportedLang;
  onSelectLang: (lang: SupportedLang) => void;
}

export const LanguageSidebar: React.FC<LanguageSidebarProps> = ({
  open,
  onClose,
  currentLang,
  onSelectLang,
}) => {
  const [filter, setFilter] = useState('');

  const filteredLanguages = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return INDIAN_LANGUAGES;
    return INDIAN_LANGUAGES.filter(
      (item) =>
        item.englishName.toLowerCase().includes(q) ||
        item.nativeLabel.toLowerCase().includes(q) ||
        item.region.toLowerCase().includes(q)
    );
  }, [filter]);

  return (
    <>
      <div
        aria-hidden={!open}
        onClick={onClose}
        className={`fixed inset-0 z-50 bg-black/40 transition-opacity duration-200 ${
          open ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      />

      <aside
        aria-label="Choose Indian regional language"
        aria-hidden={!open}
        className={`fixed top-0 left-0 z-[65] h-full w-full max-w-[360px] bg-white border-r border-[#EEEEEE] flex flex-col transition-all duration-250 ease-out will-change-transform ${
          open
            ? 'translate-x-0 shadow-2xl visible pointer-events-auto'
            : '-translate-x-full shadow-none invisible pointer-events-none'
        }`}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#EEEEEE] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#FEF2F2] text-[#DC354B] flex items-center justify-center">
              <Globe className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold text-[#111827]">
                Indian Languages
              </h2>
              <p className="text-[11px] text-[#6B7280]">
                Choose your preferred regional language
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close language slidebar"
            className="p-1.5 rounded-lg text-[#6B7280] hover:bg-[#F2F5F9] hover:text-[#111827] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Search input */}
        <div className="px-5 py-3 border-b border-[#F3F4F6]">
          <div className="relative">
            <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Search language or state..."
              aria-label="Search Indian regional languages"
              className="w-full rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] focus:bg-white pl-9 pr-3 py-2 text-xs text-[#111827] focus:outline-none focus:border-[#DC354B]"
            />
          </div>
        </div>

        {/* Languages list */}
        <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
          {filteredLanguages.map((lang) => {
            const active = currentLang === lang.code;
            return (
              <button
                key={lang.code}
                type="button"
                onClick={() => {
                  onSelectLang(lang.code);
                  onClose();
                }}
                className={`w-full flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                  active
                    ? 'border-[#DC354B] bg-[#FEF2F2]'
                    : 'border-[#EEEEEE] bg-white hover:bg-[#F9FAFB]'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span
                      className={`font-display text-sm font-bold ${
                        active ? 'text-[#DC354B]' : 'text-[#111827]'
                      }`}
                    >
                      {lang.nativeLabel}
                    </span>
                    <span className="text-xs text-[#6B7280]">{lang.englishName}</span>
                  </div>
                  <p className="text-[11px] text-[#9CA3AF] mt-0.5 truncate">{lang.region}</p>
                </div>
                {active && (
                  <span className="w-5 h-5 rounded-full bg-[#DC354B] text-white flex items-center justify-center shrink-0">
                    <Check className="w-3.5 h-3.5" />
                  </span>
                )}
              </button>
            );
          })}

          {filteredLanguages.length === 0 && (
            <p className="text-center text-xs text-[#6B7280] py-8">
              No matching languages found.
            </p>
          )}
        </div>
      </aside>
    </>
  );
};
