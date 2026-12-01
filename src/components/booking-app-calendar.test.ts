// @vitest-environment jsdom
import { createElement, type AnchorHTMLAttributes } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { datesInMonth } from '@/lib/calendar-month';

vi.mock('next/navigation', () => ({ usePathname: () => '/', useRouter: () => ({ push: vi.fn() }) }));
vi.mock('next/link', () => ({ default: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => createElement('a', props) }));
vi.mock('next/script', () => ({ default: () => null }));
import BookingApp from './booking-app';

async function tick(ms = 1) { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); }

describe('public booking calendar integration', () => {
  let occupied: boolean;
  let failed: boolean;
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-02-10T12:00:00Z'));
    vi.stubEnv('NEXT_PUBLIC_BOOKING_MODE', 'production');
    vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', '');
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    localStorage.clear();
    occupied = false;
    failed = false;
    fetchMock.mockReset().mockImplementation(async (url: string) => {
      if (url === '/api/booking-mode') return { ok: true, json: async () => ({ testMode: false }) };
      const month = new URL(url, 'https://agenda.test').searchParams.get('month');
      if (!month) throw new Error('Unexpected daily availability request.');
      if (failed) return { ok: false, status: 503, headers: new Headers() };
      return { ok: true, status: 200, headers: new Headers(), json: async () => ({ mode: 'production', month,
        days: Object.fromEntries(datesInMonth(month)!.map(date => [date, date.endsWith('-15') && !occupied ? ['09:00'] : []])),
      }) };
    });
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it('selects a date from the monthly result without a daily request and reloads on month navigation', async () => {
    const view = render(createElement(BookingApp));
    await tick();
    fireEvent.click(view.getByRole('button', { name: /^15 de fevereiro/ }));
    expect(view.getByRole('button', { name: '09:00' })).toBeTruthy();
    expect(fetchMock.mock.calls.filter(([url]) => url.startsWith('/api/availability'))).toHaveLength(1);
    fireEvent.click(view.getByRole('button', { name: 'Próximo mês' }));
    await tick();
    expect(view.getByRole('button', { name: /^15 de março/ })).toBeTruthy();
    expect(view.getByText('Selecione uma data')).toBeTruthy();
    expect(fetchMock.mock.calls.filter(([url]) => url.startsWith('/api/availability')).map(([url]) => url)).toEqual([
      '/api/availability?month=2027-02', '/api/availability?month=2027-03',
    ]);
  });

  it('removes an exhausted day automatically and clears the indicator after a failed refresh', async () => {
    const view = render(createElement(BookingApp));
    await tick();
    expect(view.container.querySelectorAll('.public-day-indicator')).toHaveLength(1);
    occupied = true;
    await tick(5 * 60_000);
    expect((view.getByRole('button', { name: /^15 de fevereiro/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(view.container.querySelectorAll('.public-day-indicator')).toHaveLength(0);
    occupied = false;
    await tick(5 * 60_000);
    expect(view.container.querySelectorAll('.public-day-indicator')).toHaveLength(1);
    failed = true;
    await tick(5 * 60_000);
    expect(view.container.querySelectorAll('.public-day-indicator')).toHaveLength(0);
    expect(view.getByText(/Não foi possível consultar a disponibilidade/)).toBeTruthy();
  });
});
