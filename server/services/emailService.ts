import nodemailer from 'nodemailer';
import QRCode from 'qrcode';
import {
  buildGoogleMapsUrl,
  type Booking,
  type EmailStatus,
  type SupportedLang,
} from '../../shared/contracts';
import { SERVER_CONFIG } from '../config';
import { escapeHtml } from '../utils/security';

export type EmailProvider = 'resend' | 'smtp' | 'none';

export interface EmailSendResult {
  emailSent: boolean;
  provider: EmailProvider;
  emailStatus: EmailStatus;
  emailHtmlPreview: string;
}

const EMAIL_COPY: Partial<
  Record<
    SupportedLang,
    {
      subjectPrefix: string;
      confirmedTitle: string;
      venueLabel: string;
      dateSlotLabel: string;
      sportLabel: string;
      paymentLabel: string;
      pinLabel: string;
      mapsCta: string;
      footerNote: string;
    }
  >
> = {
  en: {
    subjectPrefix: 'bookie Booking Confirmed',
    confirmedTitle: 'Your Sports Slot is Confirmed!',
    venueLabel: 'Venue',
    dateSlotLabel: 'Date & Time (IST)',
    sportLabel: 'Sport',
    paymentLabel: 'Payment',
    pinLabel: 'Caretaker Gate PIN',
    mapsCta: 'Open Venue in Google Maps',
    footerNote:
      'Show this QR code or 4-digit PIN at the ground gate and pay Cash directly at the counter if applicable.',
  },
  kn: {
    subjectPrefix: 'bookie ಇ-ಟಿಕೆಟ್ ದೃಢೀಕರಿಸಲಾಗಿದೆ',
    confirmedTitle: 'ನಿಮ್ಮ ಕ್ರೀಡಾ ಸ್ಲಾಟ್ ದೃಢೀಕರಿಸಲಾಗಿದೆ!',
    venueLabel: 'ಕ್ರೀಡಾಂಗಣ',
    dateSlotLabel: 'ದಿನಾಂಕ ಮತ್ತು ಸಮಯ (IST)',
    sportLabel: 'ಕ್ರೀಡೆ',
    paymentLabel: 'ಪಾವತಿ',
    pinLabel: 'ಗೇಟ್ ಪಿನ್',
    mapsCta: 'ಗೂಗಲ್ ಮ್ಯಾಪ್ಸ್‌ನಲ್ಲಿ ತೆರೆಯಿರಿ',
    footerNote: 'ಗೇಟ್‌ನಲ್ಲಿ ಈ QR ಕೋಡ್ ಅಥವಾ 4-ಅಂಕಿಯ ಪಿನ್ ತೋರಿಸಿ ಮತ್ತು ಮೈದಾನದಲ್ಲಿ ನಗದು ಪಾವತಿಸಿ.',
  },
  hi: {
    subjectPrefix: 'bookie ई-टिकट कन्फर्म हो गया',
    confirmedTitle: 'आपका स्पोर्ट्स स्लॉट कन्फर्म है!',
    venueLabel: 'मैदान / कोर्ट',
    dateSlotLabel: 'तारीख और समय (IST)',
    sportLabel: 'खेल',
    paymentLabel: 'भुगतान',
    pinLabel: 'गेट पिन',
    mapsCta: 'गूगल मैप्स में देखें',
    footerNote:
      'ग्राउंड गेट पर यह QR कोड या 4-अंकों का पिन दिखाएं और सीधे मैदान पर नकद (Cash) भुगतान करें।',
  },
};

export function getActiveEmailProvider(): EmailProvider {
  if (SERVER_CONFIG.resendApiKey) return 'resend';
  if (
    SERVER_CONFIG.smtpHost &&
    SERVER_CONFIG.smtpPort &&
    SERVER_CONFIG.smtpUser &&
    SERVER_CONFIG.smtpPass
  ) {
    return 'smtp';
  }
  return 'none';
}

function buildTicketHtml(booking: Booking, lang: SupportedLang, qrImgSrc: string): string {
  const t = EMAIL_COPY[lang] || EMAIL_COPY.en!;
  const mapsUrl = buildGoogleMapsUrl(
    booking.groundCoordinates.lat,
    booking.groundCoordinates.lng
  );
  const paymentDisplay =
    booking.amountInRupees === 0
      ? '₹0 — Free Community Ground'
      : booking.paymentStatus === 'cash_on_arrival' || booking.paymentMode === 'cash'
        ? `₹${booking.amountInRupees} — Cash (Pay Directly at Ground)`
        : `₹${booking.amountInRupees} Paid`;

  return `<!doctype html>
<html lang="${escapeHtml(lang)}">
<head><meta charset="utf-8" /><title>${escapeHtml(t.subjectPrefix)}</title></head>
<body style="margin:0;padding:24px;background:#F2F5F9;font-family:Arial,Helvetica,sans-serif;color:#333333;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#FFFFFF;border:1px solid #EEEEEE;border-radius:12px;overflow:hidden;">
    <tr>
      <td style="background:#DC354B;padding:20px 24px;color:#FFFFFF;">
        <div style="font-size:22px;font-weight:800;letter-spacing:-0.02em;">bookie</div>
        <div style="font-size:13px;opacity:0.92;margin-top:4px;">${escapeHtml(t.confirmedTitle)}</div>
      </td>
    </tr>
    <tr>
      <td style="padding:24px;">
        <div style="font-size:12px;color:#6B7280;margin-bottom:4px;">Booking ID</div>
        <div style="font-family:monospace;font-size:15px;font-weight:700;color:#111827;margin-bottom:18px;">${escapeHtml(booking.id)}</div>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-top:1px dashed #E5E7EB;border-bottom:1px dashed #E5E7EB;padding:14px 0;">
          <tr>
            <td style="padding:6px 0;font-size:13px;color:#6B7280;">${escapeHtml(t.venueLabel)}</td>
            <td style="padding:6px 0;font-size:14px;font-weight:600;text-align:right;color:#111827;">${escapeHtml(booking.groundName)} (${escapeHtml(booking.groundArea)})</td>
          </tr>
          <tr>
            <td style="padding:6px 0;font-size:13px;color:#6B7280;">${escapeHtml(t.sportLabel)}</td>
            <td style="padding:6px 0;font-size:14px;font-weight:600;text-align:right;color:#111827;">${escapeHtml(booking.sport)}</td>
          </tr>
          <tr>
            <td style="padding:6px 0;font-size:13px;color:#6B7280;">${escapeHtml(t.dateSlotLabel)}</td>
            <td style="padding:6px 0;font-size:14px;font-weight:600;text-align:right;color:#111827;">${escapeHtml(booking.dateIST)} · ${escapeHtml(booking.startTime)} – ${escapeHtml(booking.endTime)} IST</td>
          </tr>
          <tr>
            <td style="padding:6px 0;font-size:13px;color:#6B7280;">${escapeHtml(t.paymentLabel)}</td>
            <td style="padding:6px 0;font-size:14px;font-weight:600;text-align:right;color:#2E7D5B;">${escapeHtml(paymentDisplay)}</td>
          </tr>
        </table>
        <div style="text-align:center;margin:22px 0;">
          <img src="${escapeHtml(qrImgSrc)}" alt="Gate Check-In QR Code" width="168" height="168" style="display:inline-block;border:1px solid #EEEEEE;border-radius:8px;padding:8px;background:#FFFFFF;" />
          <div style="margin-top:12px;font-size:12px;color:#6B7280;">${escapeHtml(t.pinLabel)}</div>
          <div style="font-family:monospace;font-size:26px;font-weight:800;letter-spacing:0.22em;color:#DC354B;margin-top:2px;">${escapeHtml(booking.checkinPin || '----')}</div>
        </div>
        <div style="text-align:center;margin-top:16px;">
          <a href="${escapeHtml(mapsUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;background:#DC354B;color:#FFFFFF;text-decoration:none;font-size:13px;font-weight:600;padding:10px 20px;border-radius:8px;">${escapeHtml(t.mapsCta)}</a>
        </div>
        <p style="margin-top:20px;font-size:12px;color:#6B7280;text-align:center;line-height:1.5;">${escapeHtml(t.footerNote)}</p>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

async function deliverHtmlEmail(params: {
  to: string | string[];
  subject: string;
  html: string;
  bcc?: string[];
  attachments?: Array<{ filename: string; content: Buffer; cid?: string }>;
}): Promise<{ delivered: boolean; provider: EmailProvider }> {
  const provider = getActiveEmailProvider();
  if (provider === 'none') {
    return { delivered: false, provider: 'none' };
  }

  const fromAddress =
    SERVER_CONFIG.emailFrom ||
    (SERVER_CONFIG.smtpUser ? `"bookie Sports" <${SERVER_CONFIG.smtpUser}>` : 'bookie <onboarding@resend.dev>');

  // Primary Provider: Resend API
  if (provider === 'resend' && SERVER_CONFIG.resendApiKey) {
    try {
      const toList = Array.isArray(params.to) ? params.to : [params.to];
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${SERVER_CONFIG.resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromAddress,
          to: toList,
          ...(params.bcc && params.bcc.length > 0 ? { bcc: params.bcc } : {}),
          subject: params.subject,
          html: params.html,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        return { delivered: true, provider: 'resend' };
      }
      const errBody = await res.text().catch(() => '');
      console.warn('[bookie] Resend email API returned non-OK:', res.status, errBody.slice(0, 140));
      return { delivered: false, provider: 'resend' };
    } catch (err) {
      console.warn('[bookie] Resend email delivery failed (safe fallback):', (err as Error).message);
      return { delivered: false, provider: 'resend' };
    }
  }

  // Secondary Provider: Nodemailer SMTP
  if (
    provider === 'smtp' &&
    SERVER_CONFIG.smtpHost &&
    SERVER_CONFIG.smtpPort &&
    SERVER_CONFIG.smtpUser &&
    SERVER_CONFIG.smtpPass
  ) {
    try {
      const transporter = nodemailer.createTransport({
        host: SERVER_CONFIG.smtpHost,
        port: SERVER_CONFIG.smtpPort,
        secure: SERVER_CONFIG.smtpPort === 465,
        auth: {
          user: SERVER_CONFIG.smtpUser,
          pass: SERVER_CONFIG.smtpPass,
        },
        connectionTimeout: 5000,
        greetingTimeout: 5000,
        socketTimeout: 5000,
      });

      await transporter.sendMail({
        from: fromAddress,
        to: Array.isArray(params.to) ? params.to.join(',') : params.to,
        ...(params.bcc && params.bcc.length > 0 ? { bcc: params.bcc.join(',') } : {}),
        subject: params.subject,
        html: params.html,
        ...(params.attachments ? { attachments: params.attachments } : {}),
      });
      return { delivered: true, provider: 'smtp' };
    } catch (err) {
      console.warn('[bookie] SMTP email delivery failed (safe fallback):', (err as Error).message);
      return { delivered: false, provider: 'smtp' };
    }
  }

  return { delivered: false, provider: 'none' };
}

export async function sendBookingConfirmationEmail(
  booking: Booking,
  lang: SupportedLang,
  overrideRecipientEmail?: string
): Promise<EmailSendResult> {
  const qrContent = booking.qrPayload || booking.id;
  const qrDataUrl = await QRCode.toDataURL(qrContent, {
    width: 200,
    margin: 1,
    color: { dark: '#111827', light: '#FFFFFF' },
  });
  const previewHtml = buildTicketHtml(booking, lang, qrDataUrl);
  const recipient = (overrideRecipientEmail || booking.userEmail || '').trim().toLowerCase();

  const provider = getActiveEmailProvider();
  if (provider === 'none' || !recipient || !recipient.includes('@')) {
    return {
      emailSent: false,
      provider: 'none',
      emailStatus: 'preview_only',
      emailHtmlPreview: previewHtml,
    };
  }

  const copy = EMAIL_COPY[lang] || EMAIL_COPY.en!;
  const subject = `${copy.subjectPrefix} — ${booking.groundName} (${booking.dateIST} ${booking.startTime} IST)`;

  if (provider === 'smtp') {
    try {
      const qrBuffer = await QRCode.toBuffer(qrContent, {
        type: 'png',
        width: 220,
        margin: 1,
      });
      const smtpHtml = buildTicketHtml(booking, lang, 'cid:bookie-qr-code');
      const result = await deliverHtmlEmail({
        to: recipient,
        subject,
        html: smtpHtml,
        attachments: [
          {
            filename: `bookie-ticket-${booking.id}.png`,
            content: qrBuffer,
            cid: 'bookie-qr-code',
          },
        ],
      });
      return {
        emailSent: result.delivered,
        provider: result.provider,
        emailStatus: result.delivered ? 'sent' : 'failed',
        emailHtmlPreview: previewHtml,
      };
    } catch {
      return {
        emailSent: false,
        provider: 'smtp',
        emailStatus: 'failed',
        emailHtmlPreview: previewHtml,
      };
    }
  }

  // Resend API uses inline data-URI QR or clean HTML
  const result = await deliverHtmlEmail({
    to: recipient,
    subject,
    html: previewHtml,
  });
  return {
    emailSent: result.delivered,
    provider: result.provider,
    emailStatus: result.delivered ? 'sent' : 'failed',
    emailHtmlPreview: previewHtml,
  };
}

export async function sendPasswordResetEmail(params: {
  recipientEmail: string;
  fullName: string;
  otp: string;
}): Promise<{ deliveryMode: 'resend' | 'smtp' | 'preview' }> {
  const { recipientEmail, fullName, otp } = params;
  const provider = getActiveEmailProvider();
  if (provider === 'none' || !recipientEmail.includes('@')) {
    return { deliveryMode: 'preview' };
  }

  const html = `<!doctype html>
<html>
<body style="margin:0;padding:24px;background:#F2F5F9;font-family:Arial,Helvetica,sans-serif;color:#1F2937;">
  <div style="max-width:520px;margin:0 auto;background:#FFFFFF;border:1px solid #EEEEEE;border-radius:12px;overflow:hidden;">
    <div style="background:#DC354B;color:#FFFFFF;padding:18px 24px;">
      <div style="font-size:22px;font-weight:800;">bookie</div>
      <div style="font-size:13px;opacity:0.95;margin-top:2px;">Email Verification for Password Reset</div>
    </div>
    <div style="padding:24px;font-size:14px;line-height:1.6;">
      <p style="margin:0 0 12px;">Hi <strong>${escapeHtml(fullName || 'Player')}</strong>,</p>
      <p style="margin:0 0 18px;">Use the 6-digit verification code below to verify your email address and set a new bookie password:</p>
      <div style="text-align:center;margin:20px 0;">
        <div style="display:inline-block;padding:14px 28px;border-radius:10px;background:#FEF2F2;border:1px solid #FECACA;font-family:monospace;font-size:28px;font-weight:800;letter-spacing:0.28em;color:#DC354B;">
          ${escapeHtml(otp)}
        </div>
      </div>
      <p style="margin:16px 0 0;font-size:12px;color:#6B7280;">This code expires in 5 minutes. If you did not request a password reset, you can safely ignore this message.</p>
    </div>
  </div>
</body>
</html>`;

  const result = await deliverHtmlEmail({
    to: recipientEmail,
    subject: `${otp} is your bookie password reset verification code`,
    html,
  });

  if (result.delivered && (result.provider === 'resend' || result.provider === 'smtp')) {
    return { deliveryMode: result.provider };
  }
  return { deliveryMode: 'preview' };
}

export async function notifyWaitlistUsers(
  emails: string[],
  groundName: string,
  dateIST: string,
  startTime: string
): Promise<number> {
  if (emails.length === 0) return 0;
  const provider = getActiveEmailProvider();
  if (provider === 'none') return emails.length;

  await deliverHtmlEmail({
    to: SERVER_CONFIG.emailFrom || SERVER_CONFIG.smtpUser || emails[0],
    bcc: emails,
    subject: `Slot Available Now — ${groundName} (${dateIST} ${startTime} IST)`,
    html: `<p>Good news! A slot you waitlisted at <strong>${escapeHtml(groundName)}</strong> on <strong>${escapeHtml(dateIST)} at ${escapeHtml(startTime)} IST</strong> just opened up on bookie.</p>`,
  });
  return emails.length;
}
