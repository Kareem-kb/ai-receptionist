import { describe, expect, it, vi } from 'vitest';
import {
  createAppointmentActionToken,
  createSlotToken,
  isExplicitConfirmation,
  verifyAppointmentActionToken,
  verifySlotToken,
} from './appointment-safety.js';

describe('appointment mutation safety', () => {
  it('round-trips a signed slot and rejects tampering', () => {
    const token = createSlotToken({
      doctorId: '1f2fbb6e-b74a-48bf-9f4e-5b9f0870809d',
      startTime: '2026-07-18T07:00:00.000Z',
      durationMinutes: 30,
      serviceId: '6f18e30a-43fb-4719-a28d-970a4f564783',
    });
    expect(verifySlotToken(token)).toEqual(expect.objectContaining({ durationMinutes: 30 }));
    expect(() => verifySlotToken(`${token}x`)).toThrow(/invalid/);
  });

  it.each(['yes', 'confirm', 'go ahead', 'أيوه', 'أكد', 'تمام ثبت'])('accepts an explicit confirmation: %s', (message) => {
    expect(isExplicitConfirmation(message)).toBe(true);
  });

  it.each(['maybe', 'not yet', 'لا', 'yes, but change the time', 'تمام لا تثبت'])('rejects ambiguous or negated confirmation: %s', (message) => {
    expect(isExplicitConfirmation(message)).toBe(false);
  });
});

const actionPayload = (overrides: Record<string, unknown> = {}) => ({
  actionType: 'book' as const,
  conversationId: 'conversation-1',
  customerId: 'customer-1',
  proposedAiRunId: 'run-1',
  payload: { bookingId: 'booking-1' },
  ...overrides,
});

describe('a proposed action is carried in a signed, expiring token', () => {
  it('round-trips every field of a signed proposal', () => {
    const token = createAppointmentActionToken(actionPayload());
    const verified = verifyAppointmentActionToken(token);

    expect(verified.actionType).toBe('book');
    expect(verified.conversationId).toBe('conversation-1');
    expect(verified.customerId).toBe('customer-1');
    expect(verified.proposedAiRunId).toBe('run-1');
    expect(verified.payload).toEqual({ bookingId: 'booking-1' });
  });

  it('rejects a token whose payload was edited after signing', () => {
    const token = createAppointmentActionToken(actionPayload());
    const [encoded, signature] = token.split('.');
    const decoded = JSON.parse(Buffer.from(String(encoded), 'base64url').toString('utf8'));
    decoded.customerId = 'someone-else';
    const forged = Buffer.from(JSON.stringify(decoded)).toString('base64url');

    expect(() => verifyAppointmentActionToken(`${forged}.${signature}`)).toThrow(/proposal is invalid/u);
  });

  it('rejects a token signed with a different secret', () => {
    process.env.APPOINTMENT_ACTION_SECRET = 'a'.repeat(32);
    const token = createAppointmentActionToken(actionPayload());
    process.env.APPOINTMENT_ACTION_SECRET = 'b'.repeat(32);

    expect(() => verifyAppointmentActionToken(token)).toThrow(/proposal is invalid/u);
    process.env.APPOINTMENT_ACTION_SECRET = 'a'.repeat(32);
  });

  it('rejects a token with no signature at all', () => {
    expect(() => verifyAppointmentActionToken('just-the-payload')).toThrow(/proposal is invalid/u);
    expect(() => verifyAppointmentActionToken('')).toThrow(/proposal is invalid/u);
  });

  it('expires a proposal after fifteen minutes', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-07-18T10:00:00Z'));
      const token = createAppointmentActionToken(actionPayload());

      expect(() => verifyAppointmentActionToken(token)).not.toThrow();

      vi.setSystemTime(new Date('2026-07-18T10:16:00Z'));
      expect(() => verifyAppointmentActionToken(token)).toThrow(/expired/u);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects a token that is missing its identity fields', () => {
    for (const missing of [
      { actionType: undefined },
      { conversationId: undefined },
      { customerId: undefined },
      { proposedAiRunId: undefined },
    ]) {
      const token = createAppointmentActionToken(actionPayload(missing));

      expect(() => verifyAppointmentActionToken(token)).toThrow(/expired/u);
    }
  });
});

describe('a signed slot expires and refuses to be reshaped', () => {
  it('expires a slot token after fifteen minutes', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-07-18T10:00:00Z'));
      const token = createSlotToken({
        doctorId: '1f2fbb6e-b74a-48bf-9f4e-5b9f0870809d',
        startTime: '2026-07-18T07:00:00.000Z',
        durationMinutes: 30,
      });

      expect(() => verifySlotToken(token)).not.toThrow();

      vi.setSystemTime(new Date('2026-07-18T10:16:00Z'));
      expect(() => verifySlotToken(token)).toThrow(/expired/u);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects a slot token that lost its duration or doctor', () => {
    for (const broken of [{ durationMinutes: 0 }, { doctorId: '' }, { startTime: '' }]) {
      const token = createSlotToken({
        doctorId: '1f2fbb6e-b74a-48bf-9f4e-5b9f0870809d',
        startTime: '2026-07-18T07:00:00.000Z',
        durationMinutes: 30,
        ...broken,
      });

      expect(() => verifySlotToken(token)).toThrow(/expired/u);
    }
  });

  it('rejects a slot token with no signature', () => {
    expect(() => verifySlotToken('payload-only')).toThrow(/invalid/u);
  });
});

describe('confirmation wording is normalized before it is judged', () => {
  it.each(['YES', '  Confirm!!  ', 'Go   ahead', 'PROCEED...'])(
    'accepts a confirmation regardless of case, padding, or punctuation: %s',
    (message) => {
      expect(isExplicitConfirmation(message)).toBe(true);
    }
  );

  it.each(['', '   ', 'yesterday', 'yes-ish', 'confirmedly', 'booking'])(
    'rejects a word that merely resembles a confirmation: %s',
    (message) => {
      expect(isExplicitConfirmation(message)).toBe(false);
    }
  );

  it.each(['no', 'No thanks', 'do not book it', "don't do it", 'please stop', 'cancel that', 'not now'])(
    'lets an explicit refusal override any positive wording: %s',
    (message) => {
      expect(isExplicitConfirmation(message)).toBe(false);
    }
  );

  it('rejects a bare non-confirmation sentence', () => {
    expect(isExplicitConfirmation('what time is my appointment')).toBe(false);
    expect(isExplicitConfirmation('موعد غدًا')).toBe(false);
  });
});

describe('an Arabic confirmation is never rejected for containing a refusal fragment', () => {
  it.each(['موافق', 'ثبت الموعد', 'تمام ثبت', 'تأكيد', 'أكد', 'أيوه', 'نعم'])(
    'accepts a genuine Arabic confirmation: %s',
    (message) => {
      expect(isExplicitConfirmation(message)).toBe(true);
    }
  );

  it('accepts the two confirmations the old substring rule silently rejected', () => {
    // Both are listed as accepted in appointment-safety.ts, but an unbounded
    // Arabic negation alternative matched "مو" inside "موافق" and "الموعد".
    expect(isExplicitConfirmation('موافق')).toBe(true);
    expect(isExplicitConfirmation('ثبت الموعد')).toBe(true);
  });

  it.each(['موعد', 'موعد غدًا', 'مشكلة', 'لا أستطيع', 'الغ الموعد', 'مو'])(
    'still refuses when a real refusal fragment stands on its own: %s',
    (message) => {
      expect(isExplicitConfirmation(message)).toBe(false);
    }
  );

  it('lets a refusal fragment in the middle of a sentence still refuse', () => {
    expect(isExplicitConfirmation('تمام لا تثبت')).toBe(false);
    expect(isExplicitConfirmation('موافق لكن لا تؤجل')).toBe(false);
  });
});
