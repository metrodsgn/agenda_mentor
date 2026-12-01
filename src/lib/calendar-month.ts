import { isValidIsoDate } from './schedule';

export type AvailableDays = Record<string, string[]>;

export function fortalezaMonth(now: number) {
  const [year, month] = new Date(now).toLocaleDateString('en-CA', { timeZone: 'America/Fortaleza' }).split('-').map(Number);
  return new Date(year, month - 1, 1);
}

export function datesInMonth(month: string): string[] | null {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !isValidIsoDate(`${month}-01`)) return null;
  const [year, number] = month.split('-').map(Number);
  const count = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return Array.from({ length: count }, (_, index) => `${month}-${String(index + 1).padStart(2, '0')}`);
}

export function availabilityRange(dates: string[]) {
  const start = new Date(`${dates[0]}T00:00:00-03:00`);
  const end = new Date(`${dates.at(-1)}T00:00:00-03:00`);
  end.setUTCDate(end.getUTCDate() + 1);
  return { start, end };
}
