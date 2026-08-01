import { describe, expect, it } from 'vitest';
import {
  formatClinicDateTimeForPrompt,
  parseClinicExactTimeToMinutes,
  resolveClinicDateInput,
} from './clinic-time.js';

describe('clinic time helpers', () => {
  const tuesdayInJeddah = new Date('2026-07-07T09:00:00+03:00');

  it('resolves Arabic relative dates in Jeddah time', () => {
    expect(resolveClinicDateInput('بكرة', tuesdayInJeddah)).toBe('2026-07-08');
    expect(resolveClinicDateInput('بعد بكرة', tuesdayInJeddah)).toBe('2026-07-09');
  });

  it('resolves Arabic weekday names to the next matching date', () => {
    expect(resolveClinicDateInput('الخميس', tuesdayInJeddah)).toBe('2026-07-09');
  });

  it('parses Arabic exact times and Arabic numerals', () => {
    expect(parseClinicExactTimeToMinutes('الساعة ٤:٣٠ م')).toBe(16 * 60 + 30);
    expect(parseClinicExactTimeToMinutes('٤ ونص', 'afternoon')).toBe(16 * 60 + 30);
  });

  it('describes the system clock with the configured IANA timezone', () => {
    const context = formatClinicDateTimeForPrompt(tuesdayInJeddah);
    expect(context).toContain('Jeddah time (Asia/Riyadh)');
  });
});
