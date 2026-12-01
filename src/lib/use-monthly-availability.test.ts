// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { datesInMonth } from './calendar-month';
import { resetMonthlyAvailabilityClientForTests, useMonthlyAvailability } from './use-monthly-availability';

function reply(month: string, available = true) {
  return { ok: true, status: 200, headers: new Headers(), json: async () => ({
    mode: 'production', month,
    days: Object.fromEntries(datesInMonth(month)!.map(date => [date, available ? ['09:00'] : []])),
  }) };
}
async function tick(ms = 1) { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); }

describe('monthly availability refresh and request lifecycle', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-02-01T10:00:00Z'));
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset().mockResolvedValue(reply('2027-02'));
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  });
  afterEach(() => { cleanup(); resetMonthlyAvailabilityClientForTests(); vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('loads one month without making requests for individual days', async () => {
    const { result } = renderHook(() => useMonthlyAvailability('2027-02', true));
    expect(result.current.loading).toBe(true);
    await tick();
    expect(result.current.loading).toBe(false);
    expect(Object.keys(result.current.days)).toHaveLength(28);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledWith('/api/availability?month=2027-02', expect.objectContaining({ cache: 'no-store' }));
  });

  it('refreshes the visible month every five minutes and throttles repeated focus events', async () => {
    fetchMock.mockResolvedValueOnce(reply('2027-02')).mockResolvedValue(reply('2027-02', false));
    const { result } = renderHook(() => useMonthlyAvailability('2027-02', true));
    await tick();
    expect(result.current.days['2027-02-15']).toEqual(['09:00']);
    await tick(5 * 60_000);
    expect(result.current.days['2027-02-15']).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    act(() => { window.dispatchEvent(new Event('focus')); window.dispatchEvent(new Event('focus')); });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('aborts the old month and ignores its late response when navigating', async () => {
    let finish!: (value: ReturnType<typeof reply>) => void;
    fetchMock.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValue(reply('2027-03', false));
    const { result, rerender } = renderHook(({ month }) => useMonthlyAvailability(month, true), { initialProps: { month: '2027-02' } });
    await tick();
    const oldSignal = fetchMock.mock.calls[0][1].signal as AbortSignal;
    rerender({ month: '2027-03' });
    expect(result.current.days).toEqual({});
    expect(result.current.loading).toBe(true);
    await tick();
    expect(oldSignal.aborted).toBe(true);
    expect(result.current.days['2027-03-01']).toEqual([]);
    await act(async () => { finish(reply('2027-02')); });
    expect(result.current.days['2027-02-01']).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('clears old availability after failed or incomplete refreshes', async () => {
    const { result } = renderHook(() => useMonthlyAvailability('2027-02', true));
    await tick();
    fetchMock.mockRejectedValueOnce(new Error('network error'));
    act(() => result.current.refresh());
    expect(result.current.days).toEqual({});
    await tick();
    expect(result.current.error).toBeTruthy();
    expect(result.current.days).toEqual({});
    fetchMock.mockResolvedValueOnce({ ...reply('2027-02'), json: async () => ({ mode: 'production', month: '2027-02', days: { '2027-02-15': ['09:00'] } }) });
    act(() => result.current.refresh());
    await tick();
    expect(result.current.error).toBeTruthy();
    expect(result.current.days).toEqual({});
  });

  it('shows a specific 429 message, honors Retry-After and retries automatically at expiry across month navigation', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 429, headers: new Headers({ 'Retry-After': '120' }) }).mockResolvedValue(reply('2027-03'));
    const { result, rerender } = renderHook(({ month }) => useMonthlyAvailability(month, true), { initialProps: { month: '2027-02' } });
    await tick();
    expect(result.current.error).toContain('HTTP 429');
    act(() => result.current.refresh());
    await tick();
    rerender({ month: '2027-03' });
    await tick();
    expect(fetchMock).toHaveBeenCalledOnce();
    await tick(119_999);
    expect(fetchMock).toHaveBeenCalledOnce();
    await tick(21);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('deduplicates simultaneous requests for the same month across mounted calendars', async () => {
    fetchMock.mockImplementation(() => new Promise(resolve => window.setTimeout(() => resolve(reply('2027-02')), 25)));
    const first = renderHook(() => useMonthlyAvailability('2027-02', true));
    const second = renderHook(() => useMonthlyAvailability('2027-02', true));
    await tick(30);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(first.result.current.days['2027-02-01']).toEqual(['09:00']);
    expect(second.result.current.days['2027-02-01']).toEqual(['09:00']);
  });

  it('does not access live availability when disabled for demo or the admin view', async () => {
    renderHook(() => useMonthlyAvailability('2027-02', false));
    await tick(60_000);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
