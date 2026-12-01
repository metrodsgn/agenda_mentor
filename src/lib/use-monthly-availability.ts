'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { datesInMonth, type AvailableDays } from './calendar-month';
import { isValidClockTime } from './schedule';

type Snapshot = { key: string; days: AvailableDays; status: 'loading' | 'ready' | 'error'; error: string };
const unavailable = 'Não foi possível consultar a disponibilidade. Tente novamente em instantes.';

function parseDays(value: unknown, month: string): AvailableDays {
  if (!value || typeof value !== 'object') throw new Error(unavailable);
  const data = value as Record<string, unknown>;
  if (data.mode !== 'production' || data.month !== month || !data.days || typeof data.days !== 'object') throw new Error(unavailable);
  const days = data.days as Record<string, unknown>;
  return Object.fromEntries((datesInMonth(month) || []).map(date => {
    const slots = days[date];
    if (!Array.isArray(slots) || !slots.every(slot => typeof slot === 'string' && isValidClockTime(slot))) throw new Error(unavailable);
    return [date, slots];
  }));
}

export function useMonthlyAvailability(month: string, enabled: boolean) {
  const [snapshot, setSnapshot] = useState<Snapshot>({ key: '', days: {}, status: 'loading', error: '' });
  const [revision, setRevision] = useState(0);
  const retryUntil = useRef(0);
  const refresh = useCallback(() => setRevision(current => current + 1), []);
  const key = `${month}:${revision}`;

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let inFlight = false;
    let lastRequested = 0;
    let controller: AbortController | undefined;
    let requestTimeout: number | undefined;
    const load = async () => {
      if (!active || inFlight) return;
      if (Date.now() < retryUntil.current) {
        setSnapshot({ key, days: {}, status: 'error', error: 'Muitas consultas. Aguarde antes de tentar novamente.' });
        return;
      }
      inFlight = true;
      lastRequested = Date.now();
      controller = new AbortController();
      requestTimeout = window.setTimeout(() => controller?.abort(), 60_000);
      setSnapshot({ key, days: {}, status: 'loading', error: '' });
      try {
        const response = await fetch(`/api/availability?month=${encodeURIComponent(month)}`, { cache: 'no-store', signal: controller.signal });
        if (!active) return;
        if (!response.ok) {
          if (response.status === 429) {
            const wait = Number(response.headers.get('Retry-After'));
            retryUntil.current = Date.now() + (Number.isFinite(wait) && wait > 0 ? wait : 60) * 1000;
          }
          throw new Error(unavailable);
        }
        const days = parseDays(await response.json(), month);
        if (active) setSnapshot({ key, days, status: 'ready', error: '' });
      } catch {
        if (active) setSnapshot({ key, days: {}, status: 'error', error: unavailable });
      } finally { inFlight = false; window.clearTimeout(requestTimeout); }
    };
    const initial = window.setTimeout(() => { void load(); }, 0);
    const poll = window.setInterval(() => { if (document.visibilityState === 'visible' && Date.now() - lastRequested >= 30_000) void load(); }, 60_000);
    const onFocus = () => { if (Date.now() - lastRequested >= 30_000) void load(); };
    const onVisibility = () => { if (document.visibilityState === 'visible') onFocus(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      controller?.abort();
      window.clearTimeout(requestTimeout);
      window.clearTimeout(initial);
      window.clearInterval(poll);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [month, enabled, key]);

  const current = snapshot.key === key;
  return {
    days: current && snapshot.status === 'ready' ? snapshot.days : {},
    loading: enabled && (!current || snapshot.status === 'loading'),
    error: enabled && current ? snapshot.error : '',
    refresh,
  };
}
