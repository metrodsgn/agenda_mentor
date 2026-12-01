import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMonthlyAvailability, invalidateMonthlyAvailabilityCache, MONTHLY_AVAILABILITY_CACHE_TTL_MS, resetMonthlyAvailabilityCacheForTests } from './monthly-availability-cache';

describe('monthly availability cache', () => {
  afterEach(() => { resetMonthlyAvailabilityCacheForTests(); vi.useRealTimers(); });

  it('reuses a fresh month and refreshes it after the short TTL', async () => {
    vi.useFakeTimers();
    const loader = vi.fn().mockResolvedValue({ '2027-02-01': ['09:00'] });
    await getMonthlyAvailability('2027-02', loader);
    await getMonthlyAvailability('2027-02', loader);
    expect(loader).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(MONTHLY_AVAILABILITY_CACHE_TTL_MS);
    await getMonthlyAvailability('2027-02', loader);
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('coalesces concurrent misses for the same month', async () => {
    let finish!: (days: { '2027-02-01': string[] }) => void;
    const loader = vi.fn(() => new Promise<{ '2027-02-01': string[] }>(resolve => { finish = resolve; }));
    const first = getMonthlyAvailability('2027-02', loader);
    const second = getMonthlyAvailability('2027-02', loader);
    await Promise.resolve();
    expect(loader).toHaveBeenCalledOnce();
    finish({ '2027-02-01': ['09:00'] });
    await expect(Promise.all([first, second])).resolves.toEqual([{ '2027-02-01': ['09:00'] }, { '2027-02-01': ['09:00'] }]);
  });

  it('invalidates cached values after a reservation or settings mutation', async () => {
    const loader = vi.fn().mockResolvedValue({ '2027-02-01': ['09:00'] });
    await getMonthlyAvailability('2027-02', loader);
    invalidateMonthlyAvailabilityCache();
    await getMonthlyAvailability('2027-02', loader);
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('does not publish a stale in-flight response after invalidation', async () => {
    let finish!: (days: { '2027-02-01': string[] }) => void;
    const loader = vi.fn()
      .mockImplementationOnce(() => new Promise<{ '2027-02-01': string[] }>(resolve => { finish = resolve; }))
      .mockResolvedValueOnce({ '2027-02-01': [] });
    const pending = getMonthlyAvailability('2027-02', loader);
    await Promise.resolve();
    invalidateMonthlyAvailabilityCache();
    finish({ '2027-02-01': ['09:00'] });
    await expect(pending).resolves.toEqual({ '2027-02-01': [] });
    expect(loader).toHaveBeenCalledTimes(2);
  });
});
