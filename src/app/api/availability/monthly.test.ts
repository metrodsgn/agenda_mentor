import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { resetMonthlyAvailabilityCacheForTests } from '@/lib/monthly-availability-cache';

const mocks = vi.hoisted(() => ({ getSupabase: vi.fn(), getCalendarClient: vi.fn() }));
vi.mock('@/lib/integrations', () => mocks);
import { GET } from './route';

let ip = 10;
function request(query = 'month=2027-02', address = `198.51.100.${ip++}`) {
  return new NextRequest(`https://agenda.test/api/availability?${query}`, { headers: { 'x-forwarded-for': address } });
}

describe('monthly availability API', () => {
  let settings: Record<string, unknown>;
  let query: ReturnType<typeof vi.fn>;
  let own: { data: { start_at: string; end_at: string }[]; count: number; error: null | { code: string } };
  let db: { from: ReturnType<typeof vi.fn>; rpc: ReturnType<typeof vi.fn> };
  beforeEach(() => {
    resetMonthlyAvailabilityCacheForTests();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-02-01T10:00:00Z'));
    vi.stubEnv('BOOKING_MODE', 'production');
    vi.stubEnv('GOOGLE_CALENDAR_ID', 'primary');
    settings = { availability: { '1': ['09:00-11:00'] }, availability_overrides: { '2027-02-02': ['14:00-15:00'] }, blocked_dates: ['2027-02-08'], session_buffer_minutes: 0 };
    own = { data: [{ start_at: '2027-02-01T12:00:00Z', end_at: '2027-02-01T13:00:00Z' }], count: 1, error: null };
    db = {
      rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
      from: vi.fn((table: string) => table === 'mentor_settings'
        ? { select: () => ({ limit: () => ({ single: async () => ({ data: settings, error: null }) }) }) }
        : { select: () => ({ in: () => ({ lt: () => ({ gt: async () => own }) }) }) }),
    };
    query = vi.fn().mockResolvedValue({ data: { calendars: { primary: { busy: [
      { start: '2027-02-01T13:00:00Z', end: '2027-02-01T14:00:00Z' },
      { start: '2027-02-22T03:00:00Z', end: '2027-02-23T03:00:00Z' },
    ] } } } });
    mocks.getSupabase.mockReset().mockReturnValue(db);
    mocks.getCalendarClient.mockReset().mockResolvedValue({ freebusy: { query } });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

  it('loads the entire month with a single FreeBusy query and a single booking range query', async () => {
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const data = await response.json();
    expect(Object.keys(data.days)).toHaveLength(28);
    expect(data.days['2027-02-01']).toEqual([]);
    expect(data.days['2027-02-02']).toEqual(['14:00']);
    expect(data.days['2027-02-08']).toEqual([]);
    expect(data.days['2027-02-15']).toEqual(['09:00', '10:00']);
    expect(data.days['2027-02-22']).toEqual([]);
    expect(query).toHaveBeenCalledOnce();
    expect(query).toHaveBeenCalledWith(expect.objectContaining({ requestBody: expect.objectContaining({ timeMin: '2027-02-01T03:00:00.000Z', timeMax: '2027-03-01T03:00:00.000Z' }) }), expect.any(Object));
    expect(db.from.mock.calls.map(([table]) => table)).toEqual(['mentor_settings', 'bookings']);
    expect(JSON.stringify(data)).not.toContain('start_at');
  });

  it('serves repeated monthly requests from the short cache without repeating integrations', async () => {
    const first = await GET(request('month=2027-02', '198.51.100.220'));
    const second = await GET(request('month=2027-02', '198.51.100.221'));
    expect(first.status).toBe(200);
    expect(await second.json()).toEqual(await first.json());
    expect(query).toHaveBeenCalledOnce();
    expect(mocks.getSupabase).toHaveBeenCalledOnce();
  });

  it('preserves the daily API response contract for administrative rescheduling', async () => {
    const response = await GET(request('date=2027-02-15'));
    expect(await response.json()).toEqual({ mode: 'production', slots: ['09:00', '10:00'] });
  });

  it.each(['month=2027-13', 'month=2027-2', 'month=invalid', 'month=2027-02&date=2027-02-01', 'date=2027-02-30'])('rejects malformed ranges: %s', async value => {
    expect((await GET(request(value))).status).toBe(400);
    expect(mocks.getSupabase).not.toHaveBeenCalled();
  });

  it.each([
    { calendars: { primary: { errors: [{ reason: 'forbidden' }], busy: [] } } },
    { calendars: {} },
    { calendars: { primary: { busy: [{ start: null, end: null }] } } },
  ])('never reports available days when Google returns incomplete or erroneous data', async data => {
    query.mockResolvedValue({ data });
    const response = await GET(request());
    expect(response.status).toBe(503);
    expect((await response.json()).days).toBeUndefined();
  });

  it('fails closed on provider exceptions, booking query failures and truncated booking data', async () => {
    query.mockRejectedValueOnce(new Error('private details'));
    expect((await GET(request())).status).toBe(503);
    own.error = { code: 'unavailable' };
    expect((await GET(request())).status).toBe(503);
    own.error = null;
    own.count = 2;
    expect((await GET(request())).status).toBe(503);
  });

  it('fails closed on invalid configuration without querying FreeBusy', async () => {
    settings.session_buffer_minutes = -60;
    expect((await GET(request())).status).toBe(503);
    expect(query).not.toHaveBeenCalled();
  });

  it('does not access integrations for a past month or in demo', async () => {
    const past = await (await GET(request('month=2027-01'))).json();
    expect(Object.values(past.days).every(value => Array.isArray(value) && value.length === 0)).toBe(true);
    vi.stubEnv('BOOKING_MODE', 'demo');
    expect((await (await GET(request())).json()).mode).toBe('demo');
    expect(mocks.getSupabase).not.toHaveBeenCalled();
    expect(mocks.getCalendarClient).not.toHaveBeenCalled();
  });

  it('limits excessive monthly queries while allowing normal navigation and cached reads', async () => {
    vi.stubEnv('BOOKING_MODE', 'demo');
    for (let attempt = 0; attempt < 120; attempt += 1) expect((await GET(request('month=2027-02', '198.51.100.240'))).status).toBe(200);
    const response = await GET(request('month=2027-02', '198.51.100.240'));
    expect(response.status).toBe(429);
    expect(Number(response.headers.get('Retry-After'))).toBeGreaterThan(0);
  });
});
