import { describe, expect, it } from 'vitest';
import { isAllowedSlot, isValidClockTime, isValidIsoDate } from './schedule';

describe('weekly availability rules', () => {
  it('rejects impossible dates and clock times', () => {
    expect(isValidIsoDate('2027-02-29')).toBe(false);
    expect(isValidIsoDate('2028-02-29')).toBe(true);
    expect(isValidClockTime('23:59')).toBe(true);
    expect(isValidClockTime('24:00')).toBe(false);
    expect(isValidClockTime('09:60')).toBe(false);
  });
  it('enforces session length and buffer cadence using Fortaleza weekdays', () => {
    const monday = '2027-02-01';
    const schedule = { '1': ['09:00-12:00'] };
    expect(isAllowedSlot(monday, '09:00', schedule, 30)).toBe(true);
    expect(isAllowedSlot(monday, '10:30', schedule, 30)).toBe(true);
    expect(isAllowedSlot(monday, '10:00', schedule, 30)).toBe(false);
    expect(isAllowedSlot(monday, '11:30', schedule, 30)).toBe(false);
  });
});
