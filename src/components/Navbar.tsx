import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Download,
  Globe,
  Menu,
  Search,
  X,
} from 'lucide-react';
import {
  getFirstName,
  INDIAN_LANGUAGES,
  type SupportedLang,
  type UserProfile,
} from '../../shared/contracts';
import { usePWAInstall } from '../hooks/usePWA';

export type ActiveTab = 'home' | 'open-matches' | 'admin';

interface NavbarProps {
  user: UserProfile;
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  searchQuery: string;
  onSearchChange: (val: string) => void;
  currentLang: SupportedLang;
  onOpenLanguageSidebar: () => void;
  onOpenDrawer: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  user,
  activeTab,
  onSelectTab,
  searchQuery,
  onSearchChange,
  currentLang,
  onOpenLanguageSidebar,
  onOpenDrawer,
}) => {
  const { t } = useTranslation();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  const initials = (user.fullName || user.email || user.phone || 'U').slice(0, 1).toUpperCase();
  const activeLang = INDIAN_LANGUAGES.find((l) => l.code === currentLang) || INDIAN_LANGUAGES[0];

  return (
    <>
      <header className="sticky top-0 z-40 bg-white border-b border-[#EEEEEE]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3 sm:gap-4">
          {/* Left: Brand Wordmark + Global Stadium/Ground Search */}
          <div className="flex items-center gap-3 lg:gap-5 flex-1 min-w-0">
            <button
              type="button"
              onClick={() => onSelectTab('home')}
              className="font-display text-2xl font-extrabold tracking-tight text-[#DC354B] whitespace-nowrap shrink-0 cursor-pointer"
            >
              bookie
            </button>

            <div className="hidden sm:flex items-center relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-[#6B7280] absolute left-3 pointer-events-none" />
              <input
                type="search"
                aria-label={t('searchPlaceholder')}
                value={searchQuery}
                onChange={(e) => {
                  onSearchChange(e.target.value);
                  if (activeTab !== 'home') onSelectTab('home');
                }}
                placeholder={t('searchPlaceholder')}
                className="w-full rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] focus:bg-white pl-9 pr-8 py-2 text-sm text-[#1F2937] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#DC354B] focus:ring-2 focus:ring-[#DC354B]/15 transition-colors"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onSearchChange('')}
                  aria-label="Clear search"
                  className="absolute right-2.5 text-[#6B7280] hover:text-[#111827] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Center: Primary Navigation Links (Admin is inside 3-line slidebar only) */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-5 text-sm font-medium"
          >
            <button
              type="button"
              onClick={() => onSelectTab('home')}
              className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
                activeTab === 'home'
                  ? 'border-[#DC354B] text-[#DC354B] font-semibold'
                  : 'border-transparent text-[#4B5563] hover:text-[#111827]'
              }`}
            >
              {t('navGrounds')}
            </button>
            <button
              type="button"
              onClick={() => onSelectTab('open-matches')}
              className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
                activeTab === 'open-matches'
                  ? 'border-[#DC354B] text-[#DC354B] font-semibold'
                  : 'border-transparent text-[#4B5563] hover:text-[#111827]'
              }`}
            >
              {t('navOpenMatches')}
            </button>
          </nav>

          {/* Right: Dedicated Language Slidebar Button + 3-Line Menu Slidebar */}
          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            {/* Dedicated Separate Language Slidebar Trigger */}
            <button
              type="button"
              onClick={onOpenLanguageSidebar}
              aria-label="Open Indian regional languages slidebar"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white hover:bg-[#F9FAFB] px-2.5 py-1.5 text-xs font-semibold text-[#374151] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Globe className="w-3.5 h-3.5 text-[#DC354B] shrink-0" />
              <span>{activeLang.nativeLabel}</span>
            </button>

            {!isInstalled && isInstallable && (
              <button
                type="button"
                onClick={install}
                className="hidden xl:inline-flex items-center gap-1.5 rounded-lg border border-[#DC354B]/30 bg-[#FEF2F2] text-[#DC354B] hover:bg-[#FEE2E2] px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Install App</span>
              </button>
            )}

            {!isInstalled && !isInstallable && isIOS && (
              <button
                type="button"
                onClick={() => setShowIOSGuide(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] px-2.5 py-1.5 text-xs font-medium text-[#374151] hover:bg-[#F9FAFB] whitespace-nowrap shrink-0"
              >
                Install
              </button>
            )}

            {/* Top-right 3-Horizontal-Lines Menu & Profile Slidebar Trigger */}
            <button
              type="button"
              onClick={onOpenDrawer}
              aria-label="Open menu slidebar"
              className="inline-flex items-center gap-2 rounded-lg border border-[#E5E7EB] bg-white hover:bg-[#F9FAFB] px-2.5 py-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <span className="w-6 h-6 rounded-full bg-[#DC354B] text-white font-display font-bold text-xs flex items-center justify-center">
                {initials}
              </span>
              <span className="hidden sm:inline text-xs font-semibold text-[#1F2937] max-w-[90px] truncate">
                {getFirstName(user.fullName || user.email || user.phone)}
              </span>
              <Menu className="w-4 h-4 text-[#4B5563]" />
            </button>
          </div>
        </div>

        {/* Mobile secondary row: tabs */}
        <div className="md:hidden border-t border-[#F3F4F6] px-4 py-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onSelectTab('home')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
                activeTab === 'home' ? 'bg-[#DC354B] text-white' : 'text-[#4B5563] bg-[#F2F5F9]'
              }`}
            >
              {t('navGrounds')}
            </button>
            <button
              type="button"
              onClick={() => onSelectTab('open-matches')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
                activeTab === 'open-matches'
                  ? 'bg-[#DC354B] text-white'
                  : 'text-[#4B5563] bg-[#F2F5F9]'
              }`}
            >
              {t('navOpenMatches')}
            </button>
          </div>
        </div>
      </header>

      {showIOSGuide && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl border border-[#EEEEEE]">
            <h3 className="font-display text-base font-bold text-[#111827]">
              Install bookie on iPhone / iPad
            </h3>
            <p className="mt-2 text-sm text-[#4B5563] leading-relaxed">
              1. Tap the <strong>Share</strong> icon in Safari.
              <br />
              2. Scroll down and tap <strong>Add to Home Screen</strong>.
            </p>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="mt-4 w-full rounded-xl bg-[#DC354B] text-white py-2.5 text-sm font-semibold"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
};
