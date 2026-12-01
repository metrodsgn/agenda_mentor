'use client';

import { useCallback, useEffect, useState } from 'react';
import { datesInMonth, type AvailableDays } from './calendar-month';
import { isValidClockTime } from './schedule';

type Snapshot = { key: string; days: AvailableDays; status: 'loading' | 'ready' | 'error'; error: string };
type SharedRequest = { promise: Promise<AvailableDays>; controller: AbortController; subscribers: number; abortTimer?: number; timeout?: number };
const unavailable = 'Não foi possível consultar a disponibilidade. Tente novamente em instantes.';
const monthlyRequests = new Map<string, SharedRequest>();
let retryUntil = 0;
let lastAutoRequestAt = 0;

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

function rateLimitMessage() {
  const seconds = Math.max(1, Math.ceil((retryUntil - Date.now()) / 1000));
  const wait = seconds >= 60 ? `${Math.ceil(seconds / 60)} min` : `${seconds} s`;
  return `Muitas consultas de disponibilidade (HTTP 429). O calendário tentará novamente em ${wait}.`;
}

function acquireMonthlyRequest(month: string) {
  let shared = monthlyRequests.get(month);
  if (!shared) {
    const controller = new AbortController();
    const request: SharedRequest = { controller, subscribers: 0, promise: Promise.resolve({}) };
    request.timeout = window.setTimeout(() => controller.abort(), 60_000);
    request.promise = fetch(`/api/availability?month=${encodeURIComponent(month)}`, { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        if (response.status === 429) {
          const wait = Number(response.headers.get('Retry-After'));
          retryUntil = Math.max(retryUntil, Date.now() + (Number.isFinite(wait) && wait > 0 ? wait : 60) * 1000);
          throw new Error('rate-limited');
        }
        if (!response.ok) throw new Error(unavailable);
        return parseDays(await response.json(), month);
      })
      .finally(() => {
        window.clearTimeout(request.timeout);
        if (monthlyRequests.get(month) === request) monthlyRequests.delete(month);
      });
    shared = request;
    monthlyRequests.set(month, request);
  }
  if (shared.abortTimer !== undefined) window.clearTimeout(shared.abortTimer);
  shared.subscribers += 1;
  let released = false;
  return {
    promise: shared.promise,
    release: () => {
      if (released) return;
      released = true;
      shared!.subscribers -= 1;
      if (!shared!.subscribers) {
        shared!.abortTimer = window.setTimeout(() => {
          if (shared!.subscribers === 0 && monthlyRequests.get(month) === shared) shared!.controller.abort();
        }, 0);
      }
    },
  };
}

export function useMonthlyAvailability(month: string, enabled: boolean) {
  const [snapshot, setSnapshot] = useState<Snapshot>({ key: '', days: {}, status: 'loading', error: '' });
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(current => current + 1), []);
  const key = `${month}:${revision}`;

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let lastRequested = 0;
    let retryTimer: number | undefined;
    let sharedRelease: (() => void) | undefined;
    const load = async (automatic = false) => {
      if (!active) return;
      if (Date.now() < retryUntil) {
        setSnapshot({ key, days: {}, status: 'error', error: rateLimitMessage() });
        window.clearTimeout(retryTimer);
        retryTimer = window.setTimeout(() => { if (active) void load(); }, retryUntil - Date.now() + 20);
        return;
      }
      if (automatic && Date.now() - lastAutoRequestAt < 60_000) return;
      lastRequested = Date.now();
      lastAutoRequestAt = lastRequested;
      setSnapshot({ key, days: {}, status: 'loading', error: '' });
      const request = acquireMonthlyRequest(month);
      sharedRelease = request.release;
      try {
        const days = await request.promise;
        if (active) setSnapshot({ key, days, status: 'ready', error: '' });
      } catch (error) {
        if (active) {
          const limited = error instanceof Error && error.message === 'rate-limited';
          setSnapshot({ key, days: {}, status: 'error', error: limited ? rateLimitMessage() : unavailable });
          if (limited) {
            window.clearTimeout(retryTimer);
            retryTimer = window.setTimeout(() => { if (active) void load(); }, Math.max(20, retryUntil - Date.now() + 20));
          }
        }
      } finally {
        request.release();
        if (sharedRelease === request.release) sharedRelease = undefined;
      }
    };
    const initial = window.setTimeout(() => { void load(); }, 0);
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible' && Date.now() - lastRequested >= 4 * 60_000) void load(true);
    }, 5 * 60_000);
    const onFocus = () => { if (Date.now() - lastRequested >= 60_000) void load(true); };
    const onVisibility = () => { if (document.visibilityState === 'visible') onFocus(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      window.clearTimeout(initial);
      window.clearTimeout(retryTimer);
      window.clearInterval(poll);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      sharedRelease?.();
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

export function resetMonthlyAvailabilityClientForTests() {
  for (const request of monthlyRequests.values()) request.controller.abort();
  monthlyRequests.clear();
  retryUntil = 0;
  lastAutoRequestAt = 0;
}
