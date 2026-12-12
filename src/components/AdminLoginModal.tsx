import React, { useState } from 'react';
import { Eye, EyeOff, Lock, Mail, Shield, X } from 'lucide-react';
import type { AuthResponse } from '../../shared/contracts';
import { bookieApi } from '../lib/api';

interface AdminLoginModalProps {
  onClose: () => void;
  onAdminAuthenticated: (auth: AuthResponse) => Promise<void>;
}

export const AdminLoginModal: React.FC<AdminLoginModalProps> = ({
  onClose,
  onAdminAuthenticated,
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const auth = await bookieApi.adminLogin({
        email: email.trim().toLowerCase(),
        password,
      });
      await onAdminAuthenticated(auth);
    } catch (err) {
      setError((err as Error).message || 'Invalid admin email or password.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-login-title"
      className="fixed inset-0 z-[85] flex items-center justify-center bg-black/55 p-4"
    >
      <div className="w-full max-w-md rounded-2xl bg-white border border-[#EEEEEE] shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#EEEEEE] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#FEF2F2] text-[#DC354B] flex items-center justify-center">
              <Shield className="w-5 h-5" />
            </div>
            <div>
              <h2 id="admin-login-title" className="font-display text-base font-bold text-[#111827]">
                Admin Dashboard Login
              </h2>
              <p className="text-xs text-[#6B7280]">
                Enter authorized administrator credentials
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close admin login"
            className="p-1.5 rounded-lg text-[#6B7280] hover:bg-[#F2F5F9] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-2.5 text-xs text-[#B91C1C]"
            >
              {error}
            </div>
          )}

          <div>
            <label
              htmlFor="admin-email"
              className="block text-xs font-medium text-[#374151] mb-1"
            >
              Admin Email
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="admin-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Enter Gmail"
                className="w-full rounded-xl border border-[#D1D5DB] bg-white pl-9 pr-3 py-2.5 text-sm text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#DC354B]/20 focus:border-[#DC354B]"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="admin-password"
              className="block text-xs font-medium text-[#374151] mb-1"
            >
              Admin Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="admin-password"
                type={showPassword ? 'text' : 'password'}
                required
                minLength={6}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter admin password"
                className="w-full rounded-xl border border-[#D1D5DB] bg-white pl-9 pr-10 py-2.5 text-sm text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#DC354B]/20 focus:border-[#DC354B]"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide admin password' : 'Show admin password'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#111827] cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 rounded-xl border border-[#D1D5DB] bg-white hover:bg-[#F9FAFB] text-[#374151] font-semibold text-sm py-2.5 px-4 transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="flex-1 rounded-xl bg-[#DC354B] hover:bg-[#C42D41] text-white font-semibold text-sm py-2.5 px-4 transition-colors disabled:opacity-60 cursor-pointer"
            >
              {busy ? 'Verifying...' : 'Unlock Dashboard'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
