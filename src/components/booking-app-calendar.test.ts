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

function fillRequest(view: ReturnType<typeof render>) {
    fireEvent.click(view.getByRole('button', { name: /^15 de fevereiro/ }));
    fireEvent.click(view.getByRole('button', { name: '09:00' }));
    fireEvent.click(view.getByRole('button', { name: 'Continuar' }));
    fireEvent.click(view.getByRole('button', { name: /Da ideia ao negócio/ }));
    fireEvent.click(view.getByRole('button', { name: /Branding e posicionamento/ }));
    fireEvent.click(view.getByRole('button', { name: 'Continuar' }));
    fireEvent.change(view.getByLabelText('Nome completo Obrigatório'), { target: { value: 'Ana Maria Souza' } });
    fireEvent.change(view.getByLabelText('Nome da startup Obrigatório'), { target: { value: 'Startup Teste' } });
    fireEvent.change(view.getByLabelText('E-mail Obrigatório'), { target: { value: 'ana@example.com' } });
    fireEvent.change(view.getByLabelText(/WhatsApp/), { target: { value: '+55 (85) 99999-9999' } });
    fireEvent.click(view.getByRole('checkbox'));
}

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
      if (url === '/api/bookings') return { ok: true, status: 201, json: async () => ({ approvalStatus: 'awaiting_approval', emailAccepted: true, delivery: { participant: true, mentor: true } }) };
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
    expect(view.getByText('Selecione um dia para ver os horários')).toBeTruthy();
    expect(fetchMock.mock.calls.filter(([url]) => url.startsWith('/api/availability')).map(([url]) => url)).toEqual([
      '/api/availability?month=2027-02', '/api/availability?month=2027-03',
    ]);
  });

  it('sends a pending request and shows no confirmed status or Meet link before mentor approval', async () => {
    const view = render(createElement(BookingApp));
    await tick();
    fillRequest(view);
    fireEvent.click(view.getByRole('button', { name: 'Enviar solicitação' }));
    await tick();
    expect(view.getByRole('heading', { name: 'Solicitação enviada com sucesso!' })).toBeTruthy();
    expect(view.getByText(/está aguardando aprovação/)).toBeTruthy();
    expect(view.getByText(/Resend aceitou o e-mail de recebimento para envio/)).toBeTruthy();
    expect(view.getByText(/15 de fevereiro/)).toBeTruthy();
    expect(view.getByText(/09:00/)).toBeTruthy();
    expect(view.queryByRole('link', { name: /Google Meet/ })).toBeNull();
    const requestCall = fetchMock.mock.calls.find(([url]) => url === '/api/bookings');
    expect(requestCall?.[1]?.body).toContain('"whatsapp":"+5585999999999"');
  });

  it('deduplicates submission clicks and reuses the identity after a lost response', async () => {
    const original = fetchMock.getMockImplementation()!;
    let rejectFirst: (reason: Error) => void = () => {};
    let calls = 0;
    fetchMock.mockImplementation(async (url: string, options?: RequestInit) => {
      if (url !== '/api/bookings') return original(url, options);
      calls += 1;
      if (calls === 1) return new Promise((_resolve, reject) => { rejectFirst = reject; });
      return { ok: true, status: 201, json: async () => ({ delivery: { participant: true, mentor: true } }) };
    });
    const view = render(createElement(BookingApp)); await tick(); fillRequest(view);
    const submit = view.getByRole('button', { name: 'Enviar solicitação' });
    fireEvent.click(submit); fireEvent.click(submit); await tick();
    expect(calls).toBe(1);
    expect((view.getByRole('button', { name: 'Enviando…' }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { rejectFirst(new Error('Resposta perdida')); });
    fireEvent.click(view.getByRole('button', { name: 'Enviar solicitação' })); await tick();
    const submissions = fetchMock.mock.calls.filter(([url]) => url === '/api/bookings');
    expect(submissions).toHaveLength(2);
    expect(JSON.parse(submissions[0][1].body).idempotencyKey).toBe(JSON.parse(submissions[1][1].body).idempotencyKey);
    expect(view.getByRole('heading', { name: 'Solicitação enviada com sucesso!' })).toBeTruthy();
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
