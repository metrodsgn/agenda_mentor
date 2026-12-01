import type { AvailableDays } from './calendar-month';

export const MONTHLY_AVAILABILITY_CACHE_TTL_MS = 30_000;
const MAX_MONTHS = 12;

type Entry = { days: AvailableDays; expiresAt: number; revision: number };
type InFlight = { promise: Promise<AvailableDays>; revision: number };

const entries = new Map<string, Entry>();
const inFlight = new Map<string, InFlight>();
let revision = 0;

export function invalidateMonthlyAvailabilityCache() {
  revision += 1;
  entries.clear();
}

export async function getMonthlyAvailability(
  month: string,
  load: () => Promise<AvailableDays>,
  now = Date.now(),
): Promise<AvailableDays> {
  const cached = entries.get(month);
  if (cached && cached.revision === revision && cached.expiresAt > now) {
    entries.delete(month);
    entries.set(month, cached);
    return cached.days;
  }
  if (cached) entries.delete(month);

  const pending = inFlight.get(month);
  if (pending?.revision === revision) return pending.promise;

  const startedAtRevision = revision;
  const record: InFlight = {
    revision: startedAtRevision,
    promise: Promise.resolve().then(load).then(async days => {
      if (startedAtRevision !== revision) return getMonthlyAvailability(month, load);
      entries.set(month, { days, expiresAt: Date.now() + MONTHLY_AVAILABILITY_CACHE_TTL_MS, revision: startedAtRevision });
      while (entries.size > MAX_MONTHS) entries.delete(entries.keys().next().value!);
      return days;
    }).finally(() => {
      if (inFlight.get(month) === record) inFlight.delete(month);
    }),
  };
  inFlight.set(month, record);
  return record.promise;
}

export function resetMonthlyAvailabilityCacheForTests() {
  entries.clear();
  inFlight.clear();
  revision = 0;
}
