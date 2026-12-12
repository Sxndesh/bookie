import { SERVER_CONFIG } from '../config';

export interface SmsDispatchResult {
  deliveryMode: 'sms_gateway' | 'preview';
  provider: 'twilio' | 'fast2sms' | 'preview';
  smsBody: string;
}

/**
 * Formats an OTP SMS using the W3C WebOTP origin-bound standard (`@host #code`)
 * so mobile browsers (Android Chrome & iOS Safari) can automatically detect
 * and autofill the 6-digit OTP into inputs with `autocomplete="one-time-code"`.
 */
export function buildWebOtpSmsBody(otp: string, appUrl: string = SERVER_CONFIG.appUrl): string {
  let host = 'bookie.app';
  try {
    host = new URL(appUrl).host || host;
  } catch {
    // fallback host
  }
  return `Your bookie password reset code is ${otp}. Valid for 5 minutes. Do not share this code.\n\n@${host} #${otp}`;
}

export async function dispatchResetOtpSms(
  phone10: string,
  otp: string
): Promise<SmsDispatchResult> {
  const smsBody = buildWebOtpSmsBody(otp);
  const e164Phone = `+91${phone10}`;

  // 1. Optional Twilio SMS Gateway (when server env vars are configured)
  const twilioSid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const twilioToken = process.env.TWILIO_AUTH_TOKEN?.trim();
  const twilioFrom = process.env.TWILIO_FROM_NUMBER?.trim();
  if (twilioSid && twilioToken && twilioFrom) {
    try {
      const form = new URLSearchParams({
        To: e164Phone,
        From: twilioFrom,
        Body: smsBody,
      });
      const authHeader = Buffer.from(`${twilioSid}:${twilioToken}`).toString('base64');
      const res = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(twilioSid)}/Messages.json`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${authHeader}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: form.toString(),
          signal: AbortSignal.timeout(8000),
        }
      );
      if (res.ok) {
        return { deliveryMode: 'sms_gateway', provider: 'twilio', smsBody };
      }
      console.warn('[bookie] Twilio SMS returned non-OK status:', res.status);
    } catch (err) {
      console.warn('[bookie] Twilio SMS dispatch failed, using preview mode:', (err as Error).message);
    }
  }

  // 2. Optional Fast2SMS India OTP Gateway (when server env var is configured)
  const fast2SmsKey = process.env.FAST2SMS_API_KEY?.trim();
  if (fast2SmsKey) {
    try {
      const res = await fetch('https://www.fast2sms.com/dev/bulkV2', {
        method: 'POST',
        headers: {
          authorization: fast2SmsKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          route: 'otp',
          variables_values: otp,
          numbers: phone10,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        return { deliveryMode: 'sms_gateway', provider: 'fast2sms', smsBody };
      }
      console.warn('[bookie] Fast2SMS returned non-OK status:', res.status);
    } catch (err) {
      console.warn('[bookie] Fast2SMS dispatch failed, using preview mode:', (err as Error).message);
    }
  }

  // 3. Preview / Sandbox mode (no external SMS billing required)
  return {
    deliveryMode: 'preview',
    provider: 'preview',
    smsBody,
  };
}
