import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  MessageSquare,
  Phone,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  normalizeIndianPhone,
  type ForgotPasswordRequestResponse,
  type PasswordResetChannel,
} from '../../shared/contracts';
import { bookieApi } from '../lib/api';

interface ForgotPasswordPanelProps {
  initialIdentifier?: string;
  onBackToLogin: () => void;
  onResetComplete: (params: { identifier: string; message: string }) => void;
}

type RecoveryStep = 'request' | 'verify' | 'new-password';

interface WebOtpCredential extends Credential {
  code?: string;
}

export const ForgotPasswordPanel: React.FC<ForgotPasswordPanelProps> = ({
  initialIdentifier = '',
  onBackToLogin,
  onResetComplete,
}) => {
  const initialIsEmail = initialIdentifier.includes('@');
  const [channel, setChannel] = useState<PasswordResetChannel>(
    initialIsEmail ? 'email' : 'phone'
  );
  const [phoneInput, setPhoneInput] = useState(
    !initialIsEmail ? normalizeIndianPhone(initialIdentifier) : ''
  );
  const [emailInput, setEmailInput] = useState(
    initialIsEmail ? initialIdentifier.trim().toLowerCase() : ''
  );

  const [step, setStep] = useState<RecoveryStep>('request');
  const [challenge, setChallenge] = useState<ForgotPasswordRequestResponse | null>(null);
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [webOtpListening, setWebOtpListening] = useState(false);
  const [autofilledNotice, setAutofilledNotice] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);

  const [resetToken, setResetToken] = useState<string | null>(null);
  const [verifiedAccountLabel, setVerifiedAccountLabel] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const otpRefs = useRef<Array<HTMLInputElement | null>>([]);
  const otpCode = otpDigits.join('');

  // Countdown timer for Resend Code
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  // Real Browser WebOTP API listener for Phone SMS autofill (Android Chrome / supported mobile browsers)
  useEffect(() => {
    if (step !== 'verify' || channel !== 'phone') {
      setWebOtpListening(false);
      return;
    }
    if (
      typeof window === 'undefined' ||
      !('OTPCredential' in window) ||
      !navigator.credentials?.get
    ) {
      return;
    }

    const abortController = new AbortController();
    setWebOtpListening(true);

    (
      navigator.credentials.get as (options: {
        otp: { transport: string[] };
        signal: AbortSignal;
      }) => Promise<WebOtpCredential | null>
    )({
      otp: { transport: ['sms'] },
      signal: abortController.signal,
    })
      .then((cred) => {
        const digits = (cred?.code || '').replace(/\D/g, '').slice(0, 6);
        if (digits.length === 6) {
          setOtpDigits(digits.split(''));
          setAutofilledNotice(true);
        }
      })
      .catch(() => {
        // User dismissed or browser timed out — manual entry / autofill button still works
      })
      .finally(() => {
        setWebOtpListening(false);
      });

    return () => {
      abortController.abort();
    };
  }, [step, channel, challenge?.challengeId]);

  const applyOtpString = (raw: string, markAutofilled = false) => {
    const clean = raw.replace(/\D/g, '').slice(0, 6);
    if (!clean) return;
    const next = ['', '', '', '', '', ''];
    for (let i = 0; i < clean.length; i++) {
      next[i] = clean[i];
    }
    setOtpDigits(next);
    if (markAutofilled) {
      setAutofilledNotice(true);
    }
    const focusIdx = Math.min(clean.length, 5);
    otpRefs.current[focusIdx]?.focus();
  };

  const handleOtpInputChange = (index: number, rawValue: string) => {
    setError(null);
    setAutofilledNotice(false);
    const digitsOnly = rawValue.replace(/\D/g, '');
    // Handle OS SMS keyboard autofill or pasting full 6-digit OTP into any box
    if (digitsOnly.length > 1) {
      applyOtpString(digitsOnly, digitsOnly.length === 6);
      return;
    }
    const next = [...otpDigits];
    next[index] = digitsOnly;
    setOtpDigits(next);
    if (digitsOnly && index < 5) {
      otpRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (otpDigits[index]) {
        const next = [...otpDigits];
        next[index] = '';
        setOtpDigits(next);
      } else if (index > 0) {
        otpRefs.current[index - 1]?.focus();
      }
    } else if (e.key === 'ArrowLeft' && index > 0) {
      otpRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < 5) {
      otpRefs.current[index + 1]?.focus();
    }
  };

  const handleRequestCode = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);

    const identifier =
      channel === 'phone'
        ? normalizeIndianPhone(phoneInput)
        : emailInput.trim().toLowerCase();

    if (channel === 'phone' && !/^[6-9]\d{9}$/.test(identifier)) {
      setError('Enter your registered 10-digit Indian mobile number.');
      return;
    }
    if (channel === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier)) {
      setError('Enter your registered email address.');
      return;
    }

    setBusy(true);
    try {
      const res = await bookieApi.requestPasswordReset({ channel, identifier });
      setChallenge(res);
      setOtpDigits(['', '', '', '', '', '']);
      setAutofilledNotice(false);
      setResendCooldown(30);
      setStep('verify');
      window.setTimeout(() => otpRefs.current[0]?.focus(), 80);
    } catch (err) {
      setError((err as Error).message || 'Could not send verification code.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!challenge) return;
    if (otpCode.length !== 6) {
      setError('Please enter all 6 digits of the verification code.');
      return;
    }
    setBusy(true);
    try {
      const res = await bookieApi.verifyResetOtp({
        challengeId: challenge.challengeId,
        otp: otpCode,
      });
      setResetToken(res.resetToken);
      setVerifiedAccountLabel(res.accountLabel);
      setStep('new-password');
    } catch (err) {
      setError((err as Error).message || 'Verification failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!resetToken) {
      setError('Verification session expired. Please verify again.');
      setStep('request');
      return;
    }
    if (newPassword.length < 6) {
      setError('New password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password and Confirm new password do not match.');
      return;
    }

    setBusy(true);
    try {
      const res = await bookieApi.resetPassword({
        resetToken,
        newPassword,
        confirmPassword,
      });
      onResetComplete({
        identifier:
          channel === 'phone'
            ? normalizeIndianPhone(phoneInput)
            : emailInput.trim().toLowerCase() || res.identifier,
        message: res.message,
      });
    } catch (err) {
      setError((err as Error).message || 'Could not update password.');
    } finally {
      setBusy(false);
    }
  };

  const passwordsMatch =
    newPassword.length >= 6 && confirmPassword.length > 0 && newPassword === confirmPassword;

  return (
    <div className="space-y-4">
      <button
        type="button"
        onClick={onBackToLogin}
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#6B7280] hover:text-[#111827] transition-colors cursor-pointer"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        <span>Back to Sign In</span>
      </button>

      {/* Step Progress Indicator */}
      <div className="flex items-center gap-2 text-[11px] font-semibold">
        {([
          ['request', '1. Verify Account'],
          ['verify', channel === 'phone' ? '2. SMS OTP' : '2. Email Code'],
          ['new-password', '3. New Password'],
        ] as const).map(([key, label], idx) => {
          const order = { request: 0, verify: 1, 'new-password': 2 };
          const currentIdx = order[step];
          const isDone = idx < currentIdx;
          const isActive = idx === currentIdx;
          return (
            <div
              key={key}
              className={`flex-1 text-center rounded-lg py-1.5 px-2 border transition-colors ${
                isActive
                  ? 'bg-[#FEF2F2] border-[#FECACA] text-[#DC354B]'
                  : isDone
                    ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#2E7D5B]'
                    : 'bg-[#F8FAFC] border-[#E5E7EB] text-[#9CA3AF]'
              }`}
            >
              {label}
            </div>
          );
        })}
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-2.5 text-xs text-[#B91C1C]"
        >
          {error}
        </div>
      )}

      {/* STEP 1: CHOOSE PHONE SMS OR GMAIL VERIFICATION */}
      {step === 'request' && (
        <form onSubmit={handleRequestCode} className="space-y-4">
          <div>
            <p className="text-xs font-medium text-[#374151] mb-2">
              Choose how to verify your account
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setChannel('phone');
                  setError(null);
                }}
                className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                  channel === 'phone'
                    ? 'border-[#DC354B] bg-[#FEF2F2] text-[#DC354B]'
                    : 'border-[#E5E7EB] bg-white text-[#4B5563] hover:bg-[#F9FAFB]'
                }`}
              >
                <Phone className="w-3.5 h-3.5" />
                <span>SMS on Phone</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setChannel('email');
                  setError(null);
                }}
                className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                  channel === 'email'
                    ? 'border-[#DC354B] bg-[#FEF2F2] text-[#DC354B]'
                    : 'border-[#E5E7EB] bg-white text-[#4B5563] hover:bg-[#F9FAFB]'
                }`}
              >
                <Mail className="w-3.5 h-3.5" />
                <span>Verify Email</span>
              </button>
            </div>
          </div>

          {channel === 'phone' ? (
            <div>
              <label
                htmlFor="forgot-phone"
                className="block text-xs font-medium text-[#374151] mb-1"
              >
                Registered Phone Number
              </label>
              <div className="relative">
                <span className="text-xs font-mono font-semibold text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none">
                  +91
                </span>
                <input
                  id="forgot-phone"
                  type="tel"
                  inputMode="numeric"
                  required
                  maxLength={10}
                  autoComplete="tel-national"
                  value={phoneInput}
                  onChange={(e) => {
                    setPhoneInput(e.target.value.replace(/\D/g, '').slice(0, 10));
                    setError(null);
                  }}
                  placeholder="9876543210"
                  className="w-full rounded-xl border border-[#D1D5DB] bg-white pl-11 pr-3 py-2.5 text-sm font-mono text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#DC354B]/20 focus:border-[#DC354B]"
                />
              </div>
              <p className="text-[11px] text-[#6B7280] mt-1.5">
                We will send a 6-digit SMS OTP that your phone can autofill automatically.
              </p>
            </div>
          ) : (
            <div>
              <label
                htmlFor="forgot-email"
                className="block text-xs font-medium text-[#374151] mb-1"
              >
                Registered Email Address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="forgot-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={emailInput}
                  onChange={(e) => {
                    setEmailInput(e.target.value);
                    setError(null);
                  }}
                  placeholder="yourname@example.com"
                  className="w-full rounded-xl border border-[#D1D5DB] bg-white pl-9 pr-3 py-2.5 text-sm text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#DC354B]/20 focus:border-[#DC354B]"
                />
              </div>
              <p className="text-[11px] text-[#6B7280] mt-1.5">
                We will send a 6-digit verification code to confirm your email address.
              </p>
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#DC354B] hover:bg-[#C42D41] text-white font-semibold text-sm py-3 px-4 transition-colors disabled:opacity-60 cursor-pointer"
          >
            <span>
              {busy
                ? 'Sending...'
                : channel === 'phone'
                  ? 'Send SMS OTP Code'
                  : 'Send Email Verification Code'}
            </span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>
      )}

      {/* STEP 2: OTP INPUT WITH PHONE AUTOFILL & GMAIL VERIFICATION */}
      {step === 'verify' && challenge && (
        <form onSubmit={handleVerifyOtp} className="space-y-4">
          <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E7EB] p-3.5 text-xs text-[#374151]">
            <div className="flex items-start gap-2.5">
              {challenge.channel === 'phone' ? (
                <MessageSquare className="w-4 h-4 text-[#DC354B] shrink-0 mt-0.5" />
              ) : (
                <Mail className="w-4 h-4 text-[#DC354B] shrink-0 mt-0.5" />
              )}
              <div>
                <p className="font-semibold text-[#111827]">
                  {challenge.channel === 'phone'
                    ? `SMS sent to ${challenge.maskedDestination}`
                    : `Verification sent to ${challenge.maskedDestination}`}
                </p>
                <p className="text-[11px] text-[#6B7280] mt-0.5">{challenge.message}</p>
              </div>
            </div>
          </div>

          {/* Incoming SMS / Gmail Preview Card with 1-Click Auto-fill OTP when gateway is in preview mode */}
          {challenge.previewOtp && (
            <div className="rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-[#065F46] whitespace-nowrap">
                  <Sparkles className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
                  <span>
                    {challenge.channel === 'phone'
                      ? 'SMS Received (VM-BOOKIE)'
                      : 'Email Code Ready'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => applyOtpString(challenge.previewOtp!, true)}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#2E7D5B] hover:bg-[#236247] text-white px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Sparkles className="w-3 h-3" />
                  <span>Auto-fill OTP</span>
                </button>
              </div>
              <p className="text-[11px] text-[#065F46] font-mono bg-white/80 rounded-lg px-2.5 py-2 border border-[#A7F3D0]/70 whitespace-pre-line break-all">
                {challenge.previewSmsBody ||
                  `Your bookie email verification code is ${challenge.previewOtp}. Valid for 5 minutes.`}
              </p>
            </div>
          )}

          {/* 6-Digit Password OTP Section (supports OS SMS Autofill + WebOTP + Paste) */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor="otp-digit-0"
                className="text-xs font-medium text-[#374151]"
              >
                Enter 6-Digit OTP Code
              </label>
              {autofilledNotice ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2E7D5B] whitespace-nowrap">
                  <CheckCircle2 className="w-3 h-3" />
                  OTP auto-filled
                </span>
              ) : webOtpListening ? (
                <span className="text-[11px] font-medium text-[#2E7D5B] whitespace-nowrap">
                  Waiting for SMS autofill...
                </span>
              ) : null}
            </div>

            <div className="grid grid-cols-6 gap-2">
              {otpDigits.map((digit, idx) => (
                <input
                  key={idx}
                  id={`otp-digit-${idx}`}
                  ref={(el) => {
                    otpRefs.current[idx] = el;
                  }}
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  autoComplete={idx === 0 ? 'one-time-code' : 'off'}
                  aria-label={`OTP digit ${idx + 1}`}
                  maxLength={6}
                  value={digit}
                  onChange={(e) => handleOtpInputChange(idx, e.target.value)}
                  onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                  onPaste={(e) => {
                    const pasted = e.clipboardData.getData('text');
                    if (pasted) {
                      e.preventDefault();
                      applyOtpString(pasted, true);
                    }
                  }}
                  className="w-full h-12 text-center font-mono text-lg font-bold rounded-xl border border-[#D1D5DB] bg-white text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#DC354B]/25 focus:border-[#DC354B] transition-colors"
                />
              ))}
            </div>

            <div className="mt-2.5 flex items-center justify-between text-xs">
              <button
                type="button"
                onClick={() => {
                  setStep('request');
                  setError(null);
                }}
                className="text-[#6B7280] hover:text-[#111827] font-medium cursor-pointer"
              >
                Change {challenge.channel === 'phone' ? 'phone number' : 'email'}
              </button>
              <button
                type="button"
                disabled={resendCooldown > 0 || busy}
                onClick={() => void handleRequestCode()}
                className="inline-flex items-center gap-1 font-semibold text-[#DC354B] hover:text-[#B91C1C] disabled:text-[#9CA3AF] cursor-pointer disabled:cursor-not-allowed"
              >
                <RefreshCw className="w-3 h-3" />
                <span>
                  {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend Code'}
                </span>
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={busy || otpCode.length !== 6}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#DC354B] hover:bg-[#C42D41] text-white font-semibold text-sm py-3 px-4 transition-colors disabled:opacity-60 cursor-pointer"
          >
            <ShieldCheck className="w-4 h-4" />
            <span>{busy ? 'Verifying...' : 'Verify OTP & Continue'}</span>
          </button>
        </form>
      )}

      {/* STEP 3: ENTER NEW PASSWORD + CONFIRM NEW PASSWORD */}
      {step === 'new-password' && (
        <form onSubmit={handleResetPassword} className="space-y-4">
          <div className="rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] px-3.5 py-2.5 flex items-center gap-2 text-xs text-[#065F46]">
            <CheckCircle2 className="w-4 h-4 text-[#10B981] shrink-0" />
            <span>
              Verified <strong>{verifiedAccountLabel}</strong>. Set your new password below.
            </span>
          </div>

          <div>
            <label
              htmlFor="reset-new-password"
              className="block text-xs font-medium text-[#374151] mb-1"
            >
              Enter New Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="reset-new-password"
                type={showNewPassword ? 'text' : 'password'}
                required
                minLength={6}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => {
                  setNewPassword(e.target.value);
                  setError(null);
                }}
                placeholder="Enter new password (min 6 characters)"
                className="w-full rounded-xl border border-[#D1D5DB] bg-white pl-9 pr-10 py-2.5 text-sm text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#DC354B]/20 focus:border-[#DC354B]"
              />
              <button
                type="button"
                onClick={() => setShowNewPassword((prev) => !prev)}
                aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#111827] cursor-pointer"
              >
                {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label
              htmlFor="reset-confirm-password"
              className="block text-xs font-medium text-[#374151] mb-1"
            >
              Confirm New Password
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="reset-confirm-password"
                type={showConfirmPassword ? 'text' : 'password'}
                required
                minLength={6}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  setError(null);
                }}
                placeholder="Re-enter your new password"
                className="w-full rounded-xl border border-[#D1D5DB] bg-white pl-9 pr-10 py-2.5 text-sm text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#DC354B]/20 focus:border-[#DC354B]"
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword((prev) => !prev)}
                aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#111827] cursor-pointer"
              >
                {showConfirmPassword ? (
                  <EyeOff className="w-4 h-4" />
                ) : (
                  <Eye className="w-4 h-4" />
                )}
              </button>
            </div>
            {confirmPassword.length > 0 && (
              <p
                className={`mt-1.5 text-[11px] font-medium ${
                  passwordsMatch ? 'text-[#2E7D5B]' : 'text-[#DC354B]'
                }`}
              >
                {passwordsMatch ? 'Passwords match' : 'Passwords do not match yet'}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={busy || newPassword.length < 6 || newPassword !== confirmPassword}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#DC354B] hover:bg-[#C42D41] text-white font-semibold text-sm py-3 px-4 transition-colors disabled:opacity-60 cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>{busy ? 'Updating password...' : 'Save New Password'}</span>
          </button>
        </form>
      )}
    </div>
  );
};
