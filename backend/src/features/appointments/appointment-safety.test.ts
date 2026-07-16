import { describe, expect, it } from 'vitest';
import { createSlotToken, isExplicitConfirmation, verifySlotToken } from './appointments.service.js';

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
