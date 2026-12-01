import { z } from 'zod';
import { isValidClockTime, isValidIsoDate } from './schedule';
import type { AvailableDays } from './calendar-month';
export { datesInMonth, availabilityRange, type AvailableDays } from './calendar-month';

const windows = z.array(z.string().refine(value => {
  const parts = value.split('-');
  return parts.length === 2 && isValidClockTime(parts[0]) && isValidClockTime(parts[1]) && parts[0] < parts[1];
})).max(4);

export const availabilitySettingsSchema = z.object({
  availability: z.record(z.string().regex(/^[0-6]$/), windows),
  availability_overrides: z.record(z.string().refine(isValidIsoDate), windows).optional().default({}),
  blocked_dates: z.array(z.string().refine(isValidIsoDate)).optional().default([]),
  session_buffer_minutes: z.number().int().min(0).max(180).optional().default(0),
});
export type AvailabilitySettings = z.infer<typeof availabilitySettingsSchema>;
export type BusyInterval = { start?: string | null; end?: string | null };

export function calculateAvailableDays(dates: string[], settings: AvailabilitySettings, busy: BusyInterval[], now: number): AvailableDays {
  const occupied = busy.map(interval => {
    const start = interval.start ? new Date(interval.start).getTime() : NaN;
    const end = interval.end ? new Date(interval.end).getTime() : NaN;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) throw new Error('Invalid availability interval.');
    return { start, end };
  }).sort((a, b) => a.start - b.start);
  const merged: { start: number; end: number }[] = [];
  for (const interval of occupied) {
    const last = merged.at(-1);
    if (last && interval.start <= last.end) last.end = Math.max(last.end, interval.end);
    else merged.push({ ...interval });
  }
  const blocked = new Set(settings.blocked_dates);
  return Object.fromEntries(dates.map(date => {
    const slots = new Set<string>();
    if (!blocked.has(date)) {
      const weekday = String(new Date(`${date}T12:00:00-03:00`).getUTCDay());
      const dailyWindows = settings.availability_overrides[date] ?? settings.availability[weekday] ?? [];
      for (const window of dailyWindows) {
        const [from, to] = window.split('-').map(clock => {
          const [hour, minute] = clock.split(':').map(Number);
          return hour * 60 + minute;
        });
        for (let minute = from; minute + 60 <= to; minute += 60 + settings.session_buffer_minutes) {
          const time = `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
          const start = new Date(`${date}T${time}:00-03:00`).getTime();
          const end = start + 60 * 60_000;
          if (start > now && !merged.some(interval => interval.start < end && interval.end > start)) slots.add(time);
        }
      }
    }
    return [date, [...slots].sort()];
  }));
}
