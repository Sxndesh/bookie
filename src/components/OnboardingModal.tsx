import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  INDIAN_LANGUAGES,
  UpdateProfileSchema,
  type SupportedLang,
  type UserProfile,
} from '../../shared/contracts';
import { setAppLanguage } from '../i18n';
import { bookieApi } from '../lib/api';

interface OnboardingModalProps {
  user: UserProfile;
  onComplete: (updated: UserProfile) => void;
}

export const OnboardingModal: React.FC<OnboardingModalProps> = ({ user, onComplete }) => {
  const { t } = useTranslation();
  const [fullName, setFullName] = useState(user.fullName || '');
  const [phone, setPhone] = useState(user.phone || '');
  const [preferredLang, setPreferredLang] = useState<SupportedLang>(user.preferredLang || 'en');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const parsed = UpdateProfileSchema.safeParse({ fullName, phone, preferredLang });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || 'Please check your details.');
      return;
    }
    setSaving(true);
    try {
      const { user: updated } = await bookieApi.updateProfile(parsed.data);
      setAppLanguage(updated.preferredLang);
      onComplete(updated);
    } catch (err) {
      setError((err as Error).message || 'Could not save profile.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-title"
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/45 p-4"
    >
      <div className="w-full max-w-md rounded-2xl bg-white border border-[#EEEEEE] shadow-xl p-6 sm:p-7">
        <div className="mb-5">
          <div className="font-display text-lg font-extrabold text-[#DC354B] mb-1">bookie</div>
          <h2 id="onboarding-title" className="font-display text-xl font-bold text-[#1F2937]">
            {t('completeProfileTitle')}
          </h2>
          <p className="text-sm text-[#6B7280] mt-1">{t('completeProfileSub')}</p>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-4 rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-2.5 text-xs text-[#B91C1C]"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {user.email && (
            <div>
              <label htmlFor="onboard-email" className="block text-xs font-medium text-[#374151] mb-1">
                Verified Email
              </label>
              <input
                id="onboard-email"
                type="email"
                value={user.email}
                readOnly
                className="w-full rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-3 py-2 text-sm text-[#6B7280]"
              />
            </div>
          )}

          <div>
            <label htmlFor="onboard-name" className="block text-xs font-medium text-[#374151] mb-1">
              {t('fullNameLabel')}
            </label>
            <input
              id="onboard-name"
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g. Rohan Kumar"
              className="w-full rounded-lg border border-[#D1D5DB] bg-white px-3 py-2 text-sm text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#DC354B]/25 focus:border-[#DC354B]"
            />
          </div>

          <div>
            <label htmlFor="onboard-phone" className="block text-xs font-medium text-[#374151] mb-1">
              {t('mobileLabel')}
            </label>
            <div className="flex">
              <span className="inline-flex items-center px-3 rounded-l-lg border border-r-0 border-[#D1D5DB] bg-[#F9FAFB] text-sm text-[#6B7280] font-mono">
                +91
              </span>
              <input
                id="onboard-phone"
                type="tel"
                inputMode="numeric"
                maxLength={10}
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                placeholder="9845012345"
                className="w-full rounded-r-lg border border-[#D1D5DB] bg-white px-3 py-2 text-sm font-mono text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#DC354B]/25 focus:border-[#DC354B]"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="onboard-lang"
              className="block text-xs font-medium text-[#374151] mb-1.5"
            >
              {t('preferredLangLabel')}
            </label>
            <select
              id="onboard-lang"
              value={preferredLang}
              onChange={(e) => setPreferredLang(e.target.value as SupportedLang)}
              className="w-full rounded-lg border border-[#D1D5DB] bg-white px-3 py-2 text-sm text-[#111827] focus:outline-none focus:border-[#DC354B]"
            >
              {INDIAN_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.nativeLabel} ({l.englishName})
                </option>
              ))}
            </select>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-xl bg-[#DC354B] hover:bg-[#C42D41] text-white font-semibold text-sm py-3 px-4 transition-colors disabled:opacity-60 cursor-pointer"
          >
            {saving ? 'Saving...' : t('saveProfileBtn')}
          </button>
        </form>
      </div>
    </div>
  );
};
