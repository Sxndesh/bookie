import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  Mail,
  Phone,
  User,
} from 'lucide-react';
import { normalizeIndianPhone, type AuthResponse } from '../../shared/contracts';
import { bookieApi } from '../lib/api';
import {
  formatGoogleAuthError,
  isFirebaseClientConfigured,
  signInWithGoogle,
} from '../lib/firebaseClient';
import { ForgotPasswordPanel } from './ForgotPasswordPanel';
import { isTurnstileClientEnabled, TurnstileWidget } from './TurnstileWidget';

interface LoginGateProps {
  onAuthSuccess: (auth: AuthResponse) => Promise<void>;
}

export const LoginGate: React.FC<LoginGateProps> = ({ onAuthSuccess }) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [identifier, setIdentifier] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [googleFallbackBanner, setGoogleFallbackBanner] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string>('');

  const handleGoogleSignIn = async () => {
    setError(null);
    setGoogleFallbackBanner(null);
    if (!isFirebaseClientConfigured) {
      setGoogleFallbackBanner(
        'Google Sign-In is unavailable in this environment. Please sign in or create an account with your Phone Number or Email + Password right above.'
      );
      return;
    }
    setBusy(true);
    try {
      const gUser = await signInWithGoogle();
      const auth = await bookieApi.syncGoogleAuth({
        uid: gUser.uid,
        email: gUser.email,
        fullName: gUser.fullName,
        idToken: gUser.idToken,
      });
      await onAuthSuccess(auth);
    } catch (err) {
      const formatted = formatGoogleAuthError(err);
      setGoogleFallbackBanner(formatted.message);
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setGoogleFallbackBanner(null);

    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    setBusy(true);
    try {
      if (mode === 'login') {
        const trimmed = identifier.trim();
        if (!trimmed) {
          setError('Please enter your registered phone number or email address.');
          setBusy(false);
          return;
        }
        const normalizedIdentifier = trimmed.includes('@')
          ? trimmed.toLowerCase()
          : normalizeIndianPhone(trimmed) || trimmed;
        const auth = await bookieApi.login({ identifier: normalizedIdentifier, password });
        await onAuthSuccess(auth);
      } else {
        const cleanPhone = normalizeIndianPhone(phone);
        const cleanEmail = email.trim().toLowerCase();
        if (!cleanPhone && !cleanEmail) {
          setError('Please enter a valid 10-digit phone number or an email address.');
          setBusy(false);
          return;
        }
        if (isTurnstileClientEnabled && !turnstileToken) {
          setError('Please complete the human verification check before creating an account.');
          setBusy(false);
          return;
        }
        const auth = await bookieApi.register({
          fullName: fullName.trim(),
          email: cleanEmail,
          phone: cleanPhone,
          password,
          ...(turnstileToken ? { turnstileToken } : {}),
        });
        await onAuthSuccess(auth);
      }
    } catch (err) {
      setError((err as Error).message || 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F2F5F9] flex flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-[448px]">
        <main className="bg-white border border-[#EEEEEE] rounded-2xl shadow-sm p-7 sm:p-8">
          <div className="text-center mb-6">
            <div className="inline-flex items-center justify-center mb-2">
              <span className="font-display text-3xl font-extrabold tracking-tight text-[#DC354B]">
                bookie
              </span>
            </div>
            <h1 className="font-display text-xl font-bold text-[#1F2937] text-balance">
              {showForgotPassword
                ? 'Reset your password'
                : mode === 'login'
                  ? 'Sign in to bookie'
                  : 'Create your bookie account'}
            </h1>
            <p className="text-sm text-[#6B7280] mt-1">
              {showForgotPassword
                ? 'Verify via SMS OTP on your phone or email code to set a new password'
                : mode === 'login'
                  ? 'Sign in with your phone number, email, or Google account to book nearby grounds'
                  : 'Save your details once for instant ground bookings'}
            </p>
          </div>

          {showForgotPassword ? (
            <ForgotPasswordPanel
              initialIdentifier={identifier}
              onBackToLogin={() => {
                setShowForgotPassword(false);
                setError(null);
                setGoogleFallbackBanner(null);
              }}
              onResetComplete={({ identifier: updatedIdentifier, message }) => {
                setShowForgotPassword(false);
                setMode('login');
                if (updatedIdentifier) setIdentifier(updatedIdentifier);
                setPassword('');
                setError(null);
                setGoogleFallbackBanner(null);
                setSuccessNotice(message);
              }}
            />
          ) : (
            <>
              {/* Mode Tabs */}
              <div className="grid grid-cols-2 rounded-xl bg-[#F2F5F9] p-1 mb-5">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError(null);
                    setGoogleFallbackBanner(null);
                    setSuccessNotice(null);
                  }}
                  className={`rounded-lg py-2 text-xs font-semibold transition-colors cursor-pointer ${
                    mode === 'login'
                      ? 'bg-white text-[#111827] shadow-xs'
                      : 'text-[#6B7280] hover:text-[#111827]'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    setError(null);
                    setGoogleFallbackBanner(null);
                    setSuccessNotice(null);
                  }}
                  className={`rounded-lg py-2 text-xs font-semibold transition-colors cursor-pointer ${
                    mode === 'register'
                      ? 'bg-white text-[#111827] shadow-xs'
                      : 'text-[#6B7280] hover:text-[#111827]'
                  }`}
                >
                  Create Account
                </button>
              </div>

              {successNotice && (
                <div
                  role="status"
                  className="mb-4 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] px-3.5 py-2.5 text-xs text-[#065F46] flex items-start gap-2"
                >
                  <CheckCircle2 className="w-4 h-4 text-[#10B981] shrink-0 mt-0.5" />
                  <span>{successNotice}</span>
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="mb-4 rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-2.5 text-xs text-[#B91C1C]"
                >
                  {error}
                </div>
              )}

              {/* Phone or Email + Password Form */}
              <form onSubmit={handleSubmit} className="space-y-3.5">
                {mode === 'register' && (
                  <div>
                    <label
                      htmlFor="reg-name"
                      className="block text-xs font-medium text-[#374151] mb-1"
                    >
                      Full Name
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="reg-name"
                        type="text"
                        required
                        minLength={2}
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="e.g. Rohan Kumar"
                        className="w-full rounded-xl border border-[#D1D5DB] bg-white pl-9 pr-3 py-2.5 text-sm text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#DC354B]/20 focus:border-[#DC354B]"
                      />
                    </div>
                  </div>
                )}

                {mode === 'login' ? (
                  <div>
                    <label
                      htmlFor="login-identifier"
                      className="block text-xs font-medium text-[#374151] mb-1"
                    >
                      Phone Number or Email
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="login-identifier"
                        type="text"
                        required
                        autoComplete="username"
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        placeholder="9876543210 or name@example.com"
                        className="w-full rounded-xl border border-[#D1D5DB] bg-white pl-9 pr-3 py-2.5 text-sm text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#DC354B]/20 focus:border-[#DC354B]"
                      />
                    </div>
                  </div>
                ) : (
                  <>
                    <div>
                      <label
                        htmlFor="reg-phone"
                        className="block text-xs font-medium text-[#374151] mb-1"
                      >
                        Phone Number (10-digit)
                      </label>
                      <div className="relative">
                        <Phone className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="reg-phone"
                          type="tel"
                          inputMode="numeric"
                          maxLength={14}
                          value={phone}
                          onChange={(e) => setPhone(e.target.value.replace(/[^\d+\s-]/g, '').slice(0, 14))}
                          placeholder="9845012345"
                          className="w-full rounded-xl border border-[#D1D5DB] bg-white pl-9 pr-3 py-2.5 text-sm font-mono text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#DC354B]/20 focus:border-[#DC354B]"
                        />
                      </div>
                    </div>
                    <div>
                      <label
                        htmlFor="reg-email"
                        className="block text-xs font-medium text-[#374151] mb-1"
                      >
                        Email Address (recommended for booking receipts)
                      </label>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="reg-email"
                          type="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="you@example.com"
                          className="w-full rounded-xl border border-[#D1D5DB] bg-white pl-9 pr-3 py-2.5 text-sm text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#DC354B]/20 focus:border-[#DC354B]"
                        />
                      </div>
                    </div>
                  </>
                )}

                <div>
                  <label
                    htmlFor="login-password"
                    className="block text-xs font-medium text-[#374151] mb-1"
                  >
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter password (min 6 characters)"
                      className="w-full rounded-xl border border-[#D1D5DB] bg-white pl-9 pr-10 py-2.5 text-sm text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#DC354B]/20 focus:border-[#DC354B]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#111827] cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {mode === 'login' && (
                    <div className="mt-1.5 flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setShowForgotPassword(true);
                          setError(null);
                          setGoogleFallbackBanner(null);
                          setSuccessNotice(null);
                        }}
                        className="text-xs font-semibold text-[#DC354B] hover:text-[#B91C1C] transition-colors cursor-pointer"
                      >
                        Forgot Password?
                      </button>
                    </div>
                  )}
                </div>

                {mode === 'register' && (
                  <TurnstileWidget
                    onVerify={(tok) => setTurnstileToken(tok)}
                    onExpire={() => setTurnstileToken('')}
                  />
                )}

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#DC354B] hover:bg-[#C42D41] text-white font-semibold text-sm py-3 px-4 transition-colors disabled:opacity-60 cursor-pointer"
                >
                  <span>
                    {busy
                      ? 'Please wait...'
                      : mode === 'login'
                        ? 'Sign In'
                        : 'Create Account & Continue'}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>

              {/* Divider */}
              <div className="my-5 flex items-center gap-3">
                <div className="h-px flex-1 bg-[#E5E7EB]" />
                <span className="text-[11px] font-medium text-[#9CA3AF] uppercase tracking-wider">
                  or continue with
                </span>
                <div className="h-px flex-1 bg-[#E5E7EB]" />
              </div>

              {/* Standard Firebase Google Sign-In Button (Basic Profile + Email Only) */}
              <button
                type="button"
                disabled={busy}
                onClick={handleGoogleSignIn}
                className="w-full flex items-center justify-center gap-3 rounded-xl border border-[#D1D5DB] bg-white hover:bg-[#F9FAFB] text-[#1F2937] font-medium text-sm py-3 px-4 transition-colors disabled:opacity-60 cursor-pointer"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.44a5.5 5.5 0 01-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.1A12 12 0 0012 24z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.29a7.2 7.2 0 010-4.58v-3.1H1.28a12 12 0 000 10.78l4-3.1z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.76c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 001.28 6.61l4 3.1c.95-2.84 3.6-4.95 6.72-4.95z"
                  />
                </svg>
                <span>Continue with Google</span>
              </button>

              {googleFallbackBanner && (
                <div
                  role="status"
                  className="mt-3.5 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] px-3.5 py-2.5 text-xs text-[#92400E] flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
                  <span>{googleFallbackBanner}</span>
                </div>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
};
