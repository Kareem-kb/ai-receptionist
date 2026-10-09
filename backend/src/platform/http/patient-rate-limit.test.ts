import { beforeEach, describe, expect, it } from 'vitest';
import {
    consumePatientAllowance,
    forgetPatientAllowance,
    patientRateLimitKey,
} from './patient-rate-limit.js';

const minute = 60 * 1000;

beforeEach(() => {
  forgetPatientAllowance(patientRateLimitKey('whatsapp', '+966500000001'));
  forgetPatientAllowance(patientRateLimitKey('whatsapp', '+966500000002'));
});

describe('per-patient message allowance', () => {
  it('allows messages up to the cap and then refuses', () => {
    const key = patientRateLimitKey('whatsapp', '+966500000001');
    const options = { windowMs: 15 * minute, max: 3 };

    expect(consumePatientAllowance(key, { ...options, now: 0 }).allowed).toBe(true);
    expect(consumePatientAllowance(key, { ...options, now: minute }).allowed).toBe(true);
    expect(consumePatientAllowance(key, { ...options, now: 2 * minute }).allowed).toBe(true);

    const blocked = consumePatientAllowance(key, { ...options, now: 3 * minute });
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
  });

  it('never lets one patient consume another patient allowance', () => {
    const first = patientRateLimitKey('whatsapp', '+966500000001');
    const second = patientRateLimitKey('whatsapp', '+966500000002');
    const options = { windowMs: 15 * minute, max: 1 };

    expect(consumePatientAllowance(first, { ...options, now: 0 }).allowed).toBe(true);
    expect(consumePatientAllowance(first, { ...options, now: minute }).allowed).toBe(false);

    // The second patient is untouched by the first patient's exhaustion.
    expect(consumePatientAllowance(second, { ...options, now: minute }).allowed).toBe(true);
  });

  it('frees the allowance once the window has passed', () => {
    const key = patientRateLimitKey('whatsapp', '+966500000001');
    const options = { windowMs: 15 * minute, max: 1 };

    expect(consumePatientAllowance(key, { ...options, now: 0 }).allowed).toBe(true);
    expect(consumePatientAllowance(key, { ...options, now: minute }).allowed).toBe(false);

    // After the window the same patient may send again.
    expect(consumePatientAllowance(key, { ...options, now: 16 * minute }).allowed).toBe(true);
  });

  it('reports how long the patient must wait', () => {
    const key = patientRateLimitKey('whatsapp', '+966500000001');
    const options = { windowMs: 15 * minute, max: 1 };

    consumePatientAllowance(key, { ...options, now: 0 });
    const blocked = consumePatientAllowance(key, { ...options, now: 5 * minute });

    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(10 * 60);
  });

  it('scopes the key by channel so identities cannot collide', () => {
    const whatsapp = patientRateLimitKey('whatsapp', 'shared-id');
    const instagram = patientRateLimitKey('instagram', 'shared-id');
    const options = { windowMs: 15 * minute, max: 1 };

    expect(consumePatientAllowance(whatsapp, { ...options, now: 0 }).allowed).toBe(true);
    expect(consumePatientAllowance(instagram, { ...options, now: 0 }).allowed).toBe(true);
  });
});
