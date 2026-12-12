import { SERVER_CONFIG } from '../config';

const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export interface TurnstileVerificationResult {
  ok: boolean;
  bypassed: boolean;
  error?: string;
}

/**
 * Verifies a Cloudflare Turnstile token server-side ONLY when both
 * TURNSTILE_SECRET_KEY and VITE_TURNSTILE_SITE_KEY are configured.
 * Gracefully bypasses in local preview environments where keys are unset.
 */
export async function verifyTurnstileToken(
  token: string | undefined,
  remoteIp?: string,
  opts?: {
    enabled?: boolean;
    secretKey?: string | null;
    fetchImpl?: typeof fetch;
  }
): Promise<TurnstileVerificationResult> {
  const enabled = opts?.enabled ?? SERVER_CONFIG.turnstileEnabled;
  const secretKey = opts?.secretKey ?? SERVER_CONFIG.turnstileSecretKey;

  if (!enabled || !secretKey) {
    return { ok: true, bypassed: true };
  }

  const trimmedToken = (token || '').trim();
  if (!trimmedToken) {
    return {
      ok: false,
      bypassed: false,
      error: 'Please complete the human verification check and try again.',
    };
  }

  const fetchImpl = opts?.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const form = new URLSearchParams();
    form.set('secret', secretKey);
    form.set('response', trimmedToken);
    if (remoteIp) {
      form.set('remoteip', remoteIp);
    }

    const res = await fetchImpl(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      signal: controller.signal,
    });

    if (!res.ok) {
      return {
        ok: false,
        bypassed: false,
        error: 'Human verification service returned an error. Please retry.',
      };
    }

    const data = (await res.json()) as { success?: boolean; 'error-codes'?: string[] };
    if (data.success === true) {
      return { ok: true, bypassed: false };
    }

    return {
      ok: false,
      bypassed: false,
      error: 'Human verification failed or expired. Please retry the check.',
    };
  } catch {
    return {
      ok: false,
      bypassed: false,
      error: 'Could not reach human verification service. Please try again.',
    };
  } finally {
    clearTimeout(timeout);
  }
}
