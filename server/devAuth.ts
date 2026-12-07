import crypto from 'crypto';

const SALT = 'karaksha_dev_salt_2026';
// Precomputed scryptSync digest for the default developer passcode
const DEFAULT_PIN_DIGEST_HEX =
  '7226599b9e583f5be0854df84c4889d043ee2567f20e3390fbff9f6397d23fe2';

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 2 * 60 * 1000; // 2 minutes temporary lockout
const SESSION_TTL_MS = 15 * 60 * 1000; // 15 minutes ephemeral session

interface AttemptRecord {
  failedCount: number;
  lockedUntil: number;
}

interface DevSession {
  token: string;
  expiresAt: number;
  ip: string;
}

const attemptMap = new Map<string, AttemptRecord>();
const sessionMap = new Map<string, DevSession>();

// Periodically purge expired dev sessions and stale lockouts
setInterval(() => {
  const now = Date.now();
  for (const [token, session] of sessionMap.entries()) {
    if (session.expiresAt <= now) {
      sessionMap.delete(token);
    }
  }
  for (const [key, rec] of attemptMap.entries()) {
    if (rec.lockedUntil > 0 && rec.lockedUntil <= now) {
      attemptMap.delete(key);
    }
  }
}, 60 * 1000).unref();

function getExpectedDigest(): Buffer {
  const envPin = process.env.DEV_PANEL_PIN?.trim();
  if (envPin) {
    return crypto.scryptSync(envPin, SALT, 32);
  }
  return Buffer.from(DEFAULT_PIN_DIGEST_HEX, 'hex');
}

export function verifyDevPin(
  clientKey: string,
  submittedPin: string
):
  | { ok: true; token: string; expiresAt: number }
  | { ok: false; error: string; lockedSeconds?: number; remainingAttempts?: number } {
  const now = Date.now();
  const record = attemptMap.get(clientKey);

  if (record && record.lockedUntil > now) {
    const lockedSeconds = Math.ceil((record.lockedUntil - now) / 1000);
    return {
      ok: false,
      error: `تم قفل الدخول مؤقتاً بسبب كثرة المحاولات الخاطئة. انتظر ${lockedSeconds} ثانية.`,
      lockedSeconds,
    };
  }

  if (!process.env.DEV_PANEL_PIN?.trim()) {
    return { ok: false, error: 'لوحة المطوّر مقفلة.' };
  }

  const cleanPin = typeof submittedPin === 'string' ? submittedPin.trim() : '';
  const candidateDigest = crypto.scryptSync(cleanPin, SALT, 32);
  const expectedDigest = getExpectedDigest();

  const matches =
    candidateDigest.length === expectedDigest.length &&
    crypto.timingSafeEqual(candidateDigest, expectedDigest);

  if (!matches) {
    const prevFailed = record && record.lockedUntil <= now ? record.failedCount : 0;
    const nextFailed = prevFailed + 1;

    if (nextFailed >= MAX_FAILED_ATTEMPTS) {
      const lockedUntil = now + LOCKOUT_MS;
      attemptMap.set(clientKey, { failedCount: nextFailed, lockedUntil });
      return {
        ok: false,
        error: 'تجاوزت الحد المسموح من المحاولات. تم قفل الدخول لمدة دقيقتين.',
        lockedSeconds: Math.ceil(LOCKOUT_MS / 1000),
      };
    }

    attemptMap.set(clientKey, { failedCount: nextFailed, lockedUntil: 0 });
    const remainingAttempts = MAX_FAILED_ATTEMPTS - nextFailed;
    return {
      ok: false,
      error: `الرمز غلط! باقيلك ${remainingAttempts} محاولات قبل القفل المؤقت.`,
      remainingAttempts,
    };
  }

  // Success: clear failed attempts and issue ephemeral token
  attemptMap.delete(clientKey);
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = now + SESSION_TTL_MS;
  sessionMap.set(token, { token, expiresAt, ip: clientKey });

  return { ok: true, token, expiresAt };
}

export function validateDevToken(token: string | undefined | null): DevSession | null {
  if (!token || typeof token !== 'string') return null;
  const session = sessionMap.get(token);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    sessionMap.delete(token);
    return null;
  }
  return session;
}

export function revokeDevToken(token: string | undefined | null): void {
  if (!token) return;
  sessionMap.delete(token);
}
