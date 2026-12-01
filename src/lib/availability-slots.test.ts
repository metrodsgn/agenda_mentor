import { describe, expect, it } from 'vitest';
import { availabilityRange, availabilitySettingsSchema, calculateAvailableDays, datesInMonth } from './availability-slots';
import { fortalezaMonth } from './calendar-month';

const settings = availabilitySettingsSchema.parse({ availability: { '1': ['09:00-12:00'], '2': ['09:00-12:00'] }, session_buffer_minutes: 30 });
const now = new Date('2027-02-01T11:00:00Z').getTime();

describe('monthly availability calculations', () => {
  it('validates months and includes leap days and exclusive Fortaleza boundaries', () => {
    expect(datesInMonth('2028-02')).toHaveLength(29);
    expect(datesInMonth('2027-02')).toHaveLength(28);
    expect(datesInMonth('2027-13')).toBeNull();
    expect(datesInMonth('2027-2')).toBeNull();
    const range = availabilityRange(datesInMonth('2027-12')!);
    expect(range.start.toISOString()).toBe('2027-12-01T03:00:00.000Z');
    expect(range.end.toISOString()).toBe('2028-01-01T03:00:00.000Z');
    const month = fortalezaMonth(new Date('2027-03-01T01:00:00Z').getTime());
    expect(month.getMonth()).toBe(1);
  });

  it('combines weekly hours, overrides, blocked dates and buffer cadence', () => {
    const config = { ...settings, availability_overrides: { '2027-02-02': ['14:00-17:00'], '2027-02-03': ['09:00-10:00'] }, blocked_dates: ['2027-02-03'] };
    const days = calculateAvailableDays(['2027-02-01', '2027-02-02', '2027-02-03', '2027-02-04'], config, [], now);
    expect(days).toEqual({ '2027-02-01': ['09:00', '10:30'], '2027-02-02': ['14:00', '15:30'], '2027-02-03': [], '2027-02-04': [] });
  });

  it('removes a full day when Google busy time and existing bookings occupy all slots', () => {
    const days = calculateAvailableDays(['2027-02-01'], settings, [
      { start: '2027-02-01T12:00:00Z', end: '2027-02-01T13:00:00Z' },
      { start: '2027-02-01T13:30:00Z', end: '2027-02-01T14:30:00Z' },
    ], now);
    expect(days['2027-02-01']).toEqual([]);
  });

  it('rejects partial overlaps but permits adjacent events and removes past slots', () => {
    const days = calculateAvailableDays(['2027-02-01'], settings, [{ start: '2027-02-01T13:00:00Z', end: '2027-02-01T13:31:00Z' }], now);
    expect(days['2027-02-01']).toEqual(['09:00']);
    expect(calculateAvailableDays(['2027-02-01'], settings, [], new Date('2027-02-01T13:00:00Z').getTime())['2027-02-01']).toEqual(['10:30']);
    expect(calculateAvailableDays(['2027-02-01'], settings, [], new Date('2027-02-02T00:00:00Z').getTime())['2027-02-01']).toEqual([]);
  });

  it('fails closed on malformed intervals or schedule windows', () => {
    expect(() => calculateAvailableDays(['2027-02-01'], settings, [{ start: null, end: null }], now)).toThrow();
    expect(availabilitySettingsSchema.safeParse({ availability: { '1': ['25:00-26:00'] } }).success).toBe(false);
    expect(availabilitySettingsSchema.safeParse({ availability: { '1': ['10:00-09:00'] } }).success).toBe(false);
  });
});
