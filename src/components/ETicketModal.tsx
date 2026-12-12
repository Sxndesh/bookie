import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { QRCodeSVG } from 'qrcode.react';
import {
  Banknote,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Mail,
  MapPin,
  Send,
  Share2,
  WifiOff,
  X,
} from 'lucide-react';
import { buildGoogleMapsUrl, type Booking } from '../../shared/contracts';
import { bookieApi } from '../lib/api';

interface ETicketModalProps {
  booking: Booking;
  initialShowEmail?: boolean;
  initialEmailSent?: boolean;
  onClose: () => void;
  onEmailSent?: (updated: Booking, delivered: boolean) => void;
}

export const ETicketModal: React.FC<ETicketModalProps> = ({
  booking,
  initialShowEmail = false,
  initialEmailSent = false,
  onClose,
  onEmailSent,
}) => {
  const { t } = useTranslation();
  const [showEmailPreview, setShowEmailPreview] = useState(initialShowEmail);
  const [showEmailForm, setShowEmailForm] = useState(false);
  const [recipientEmail, setRecipientEmail] = useState(booking.userEmail || '');
  const [sendingEmail, setSendingEmail] = useState(false);
  const [emailDelivered, setEmailDelivered] = useState(
    initialEmailSent || booking.emailStatus === 'sent'
  );
  const [emailNotice, setEmailNotice] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [copiedReceipt, setCopiedReceipt] = useState(false);

  const mapsUrl = buildGoogleMapsUrl(
    booking.groundCoordinates.lat,
    booking.groundCoordinates.lng
  );

  const paymentSummary =
    booking.amountInRupees === 0
      ? '₹0 (Free Community Ground)'
      : `₹${booking.amountInRupees} — Cash (Pay Directly at Ground)`;

  const plainTextReceipt = [
    '=== BOOKIE BOOKING CONFIRMATION RECEIPT ===',
    `Booking ID: ${booking.id}`,
    `Confirmation / Gate PIN: ${booking.checkinPin || '----'}`,
    `Venue: ${booking.groundName} (${booking.groundArea})`,
    `Sport: ${booking.sport}`,
    `Date (IST): ${booking.dateIST}`,
    `Time Slot: ${booking.startTime} - ${booking.endTime} IST (${booking.hours}h)`,
    `Player: ${booking.userName}`,
    `Payment: ${paymentSummary}`,
    `Directions: ${mapsUrl}`,
    '===========================================',
  ].join('\n');

  const whatsappText = encodeURIComponent(
    `Join my ${booking.sport} game on bookie!\nVenue: ${booking.groundName} (${booking.groundArea})\nDate & Time: ${booking.dateIST}, ${booking.startTime}–${booking.endTime} IST\n${
      booking.amountInRupees === 0
        ? 'Cost: ₹0 Free Community Ground'
        : `Payment: ₹${booking.amountInRupees} Cash at Ground`
    }\nMaps: ${mapsUrl}`
  );
  const whatsappUrl = `https://wa.me/?text=${whatsappText}`;

  const handleCopyReceipt = async () => {
    try {
      await navigator.clipboard.writeText(plainTextReceipt);
      setCopiedReceipt(true);
      window.setTimeout(() => setCopiedReceipt(false), 2500);
    } catch {
      // Fallback for restricted clipboard contexts
      const textarea = document.createElement('textarea');
      textarea.value = plainTextReceipt;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      textarea.remove();
      setCopiedReceipt(true);
      window.setTimeout(() => setCopiedReceipt(false), 2500);
    }
  };

  const handleDownloadReceipt = () => {
    const content = booking.emailHtmlPreview || plainTextReceipt;
    const isHtml = Boolean(booking.emailHtmlPreview);
    const blob = new Blob([content], {
      type: isHtml ? 'text/html;charset=utf-8' : 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bookie-receipt-${booking.id}.${isHtml ? 'html' : 'txt'}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleSendBackendEmail = async () => {
    setEmailError(null);
    setEmailNotice(null);
    const trimmed = recipientEmail.trim().toLowerCase();
    if (!trimmed || !trimmed.includes('@')) {
      setEmailError('Please enter a valid email address.');
      return;
    }
    setSendingEmail(true);
    try {
      const res = await bookieApi.resendBookingEmail(booking.id, trimmed);
      setEmailDelivered(res.emailSent);
      setEmailNotice(res.message);
      if (res.emailSent) {
        setShowEmailForm(false);
      }
      onEmailSent?.(res.booking, res.emailSent);
    } catch (err) {
      setEmailError((err as Error).message || 'Could not send confirmation email.');
    } finally {
      setSendingEmail(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ticket-title"
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 p-4 overflow-y-auto"
    >
      <div className="w-full max-w-md my-auto">
        {showEmailPreview && booking.emailHtmlPreview ? (
          <div className="rounded-2xl bg-white border border-[#EEEEEE] shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#EEEEEE] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Mail className="w-4 h-4 text-[#DC354B]" />
                <h2 className="font-display text-sm font-bold text-[#111827]">
                  Booking Confirmation Receipt Preview
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowEmailPreview(false)}
                className="text-xs font-semibold text-[#DC354B] hover:underline cursor-pointer"
              >
                Back to Receipt
              </button>
            </div>
            <iframe
              title="Booking Confirmation HTML Receipt Preview"
              sandbox="allow-popups allow-popups-to-escape-sandbox"
              srcDoc={booking.emailHtmlPreview}
              className="w-full h-[520px] bg-[#F2F5F9] border-0"
            />
          </div>
        ) : (
          <div className="rounded-2xl bg-white border border-[#EEEEEE] shadow-2xl overflow-hidden">
            {/* Crimson BookMyShow Receipt Header */}
            <div className="bg-[#DC354B] text-white px-6 py-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-5 h-5" />
                <div>
                  <h2 id="ticket-title" className="font-display text-base font-bold leading-tight">
                    {t('ticketConfirmed')}
                  </h2>
                  <p className="text-[11px] text-white/90 font-mono">{booking.id}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close receipt"
                className="p-1.5 rounded-lg text-white/90 hover:bg-white/15 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Top Ticket Info */}
            <div className="p-6 space-y-4">
              <div>
                <p className="text-xs font-medium text-[#6B7280]">{booking.sport}</p>
                <h3 className="font-display text-lg font-extrabold text-[#111827] mt-0.5">
                  {booking.groundName}
                </h3>
                <p className="text-xs text-[#6B7280] mt-1 flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-[#DC354B] shrink-0" />
                  <span>{booking.groundArea}</span>
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3 rounded-xl bg-[#F8FAFC] border border-[#EEEEEE] p-3.5 text-xs">
                <div>
                  <span className="text-[#6B7280] block">Date (IST)</span>
                  <span className="font-mono font-bold text-[#111827] tabular-nums">
                    {booking.dateIST}
                  </span>
                </div>
                <div>
                  <span className="text-[#6B7280] block">Time Slot</span>
                  <span className="font-mono font-bold text-[#111827] tabular-nums">
                    {booking.startTime} – {booking.endTime}
                  </span>
                </div>
                <div>
                  <span className="text-[#6B7280] block">Payment Mode</span>
                  <span className="font-semibold text-[#2E7D5B] tabular-nums inline-flex items-center gap-1">
                    <Banknote className="w-3.5 h-3.5 shrink-0" />
                    {booking.amountInRupees === 0
                      ? '₹0 Free'
                      : `₹${booking.amountInRupees} Cash at Ground`}
                  </span>
                </div>
                <div>
                  <span className="text-[#6B7280] block">Player</span>
                  <span className="font-semibold text-[#111827] truncate block">
                    {booking.userName}
                  </span>
                </div>
              </div>
            </div>

            {/* Authentic Radial-Notched Perforated Divider */}
            <div className="ticket-tear-line mx-0" />

            {/* Bottom QR + Gate PIN + Copy/Download Receipt + Backend Email Delivery */}
            <div className="p-6 flex flex-col items-center text-center">
              <div className="p-3 rounded-xl border border-[#EEEEEE] bg-white">
                <QRCodeSVG
                  value={booking.qrPayload || booking.id}
                  size={148}
                  level="M"
                  fgColor="#111827"
                />
              </div>

              <div className="mt-3">
                <span className="text-[11px] font-medium text-[#6B7280] block">
                  {t('gatePin')}
                </span>
                <span className="font-mono text-2xl font-extrabold tracking-[0.22em] text-[#DC354B] tabular-nums">
                  {booking.checkinPin || '----'}
                </span>
              </div>

              <p className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-[#2E7D5B] font-medium">
                <WifiOff className="w-3 h-3" />
                <span>{t('offlineSaved')}</span>
              </p>

              {/* Copy & Download Receipt Buttons (Always available offline & without email secrets) */}
              <div className="w-full mt-4 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleCopyReceipt}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#111827] hover:bg-[#1F2937] text-white py-2.5 px-3 text-xs font-semibold transition-colors cursor-pointer"
                >
                  {copiedReceipt ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#34D399]" />
                      <span>Receipt Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Receipt</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadReceipt}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#D1D5DB] bg-white hover:bg-[#F9FAFB] text-[#1F2937] py-2.5 px-3 text-xs font-semibold transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#DC354B]" />
                  <span>Download Receipt</span>
                </button>
              </div>

              {/* Backend Email Confirmation Box (Resend / SMTP with Safe Fallback) */}
              <div className="w-full mt-3 rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] p-3.5 text-left">
                {emailDelivered ? (
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#2E7D5B]">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>
                      Confirmation email sent to {recipientEmail || booking.userEmail}!
                    </span>
                  </div>
                ) : !showEmailForm ? (
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#111827]">
                        Booking Receipt Ready
                      </p>
                      <p className="text-[11px] text-[#6B7280] leading-snug">
                        Saved in-app. Optionally email a copy via server mail.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setEmailError(null);
                        setEmailNotice(null);
                        setShowEmailForm(true);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#DC354B] hover:bg-[#C42D41] text-white px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Mail className="w-3.5 h-3.5" />
                      <span>Email Receipt</span>
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <p className="text-xs font-bold text-[#111827]">
                      Send Booking Confirmation Email
                    </p>
                    <input
                      type="email"
                      value={recipientEmail}
                      onChange={(e) => setRecipientEmail(e.target.value)}
                      placeholder="yourname@example.com"
                      aria-label="Recipient email address"
                      className="w-full rounded-lg border border-[#D1D5DB] bg-white px-3 py-2 text-xs text-[#111827] focus:outline-none focus:border-[#DC354B]"
                    />
                    {emailError && (
                      <p className="text-[11px] text-[#B91C1C]" role="alert">
                        {emailError}
                      </p>
                    )}
                    {emailNotice && !emailDelivered && (
                      <p className="text-[11px] text-[#4B5563]" role="status">
                        {emailNotice}
                      </p>
                    )}
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={sendingEmail}
                        onClick={handleSendBackendEmail}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#2E7D5B] hover:bg-[#25664A] text-white py-2 px-3 text-xs font-semibold transition-colors disabled:opacity-60 cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>{sendingEmail ? 'Sending...' : 'Send Email Copy'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={sendingEmail}
                        onClick={() => setShowEmailForm(false)}
                        className="rounded-lg border border-[#D1D5DB] bg-white hover:bg-[#F3F4F6] text-[#374151] py-2 px-3 text-xs font-semibold cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Action Buttons */}
              <div className="w-full mt-3 space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <a
                    href={mapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#D1D5DB] bg-white hover:bg-[#F9FAFB] text-[#1F2937] py-2.5 px-3 text-xs font-semibold transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-[#DC354B]" />
                    <span>Google Maps</span>
                  </a>
                  <a
                    href={whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#2E7D5B] hover:bg-[#25664A] text-white py-2.5 px-3 text-xs font-semibold transition-colors"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>WhatsApp</span>
                  </a>
                </div>

                {booking.emailHtmlPreview && (
                  <button
                    type="button"
                    onClick={() => setShowEmailPreview(true)}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] hover:bg-[#EEF2F6] text-[#374151] py-2 px-3 text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <Mail className="w-3.5 h-3.5 text-[#DC354B]" />
                    <span>View Printable HTML Receipt</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
