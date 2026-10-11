/* Per-patient message allowance, keyed by channel identity rather than IP.
   A single abusive patient must not be able to lock out every other patient,
   which is what a single global limiter allows. */

interface AllowanceWindow {
  readonly windowMs: number;
  readonly max: number;
}

export interface PatientRateLimitOptions extends AllowanceWindow {
  readonly now?: number;
}

export interface PatientRateLimitResult {
  readonly allowed: boolean;
  readonly remaining: number;
  readonly retryAfterSeconds: number;
}

const windows = new Map<string, number[]>();

const DEFAULT_OPTIONS: AllowanceWindow = { windowMs: 15 * 60 * 1000, max: 40 };

export const patientRateLimitKey = (channel: string, externalUserId: string): string =>
  `${channel}:${externalUserId}`;

export const consumePatientAllowance = (
  key: string,
  options: PatientRateLimitOptions = DEFAULT_OPTIONS
): PatientRateLimitResult => {
  const now = options.now ?? Date.now();
  const fresh = (windows.get(key) ?? []).filter(
    (timestamp) => now - timestamp < options.windowMs
  );

  if (fresh.length >= options.max) {
    const oldest = fresh[0] ?? now;
    windows.set(key, fresh);
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((oldest + options.windowMs - now) / 1000)),
    };
  }

  fresh.push(now);
  windows.set(key, fresh);
  return {
    allowed: true,
    remaining: options.max - fresh.length,
    retryAfterSeconds: 0,
  };
};

/* Keeps the in-memory map from growing without bound. */
export const forgetPatientAllowance = (key: string): void => {
  windows.delete(key);
};
