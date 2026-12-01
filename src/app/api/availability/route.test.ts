import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({ getCalendarClient: vi.fn(), getSupabase: vi.fn() }));
vi.mock('@/lib/integrations', () => mocks);

import { GET } from './route';

describe('public availability route', () => {
  beforeEach(() => {
    mocks.getCalendarClient.mockReset();
    mocks.getSupabase.mockReset();
  });

  it('limits availability requests to 120 per ten minutes per IP', async () => {
    vi.stubEnv('BOOKING_MODE', 'demo');
    const makeRequest = () => new NextRequest('https://agenda.test/api/availability?date=2027-02-01', { headers: { 'x-forwarded-for': '203.0.113.8, 198.51.100.94' } });
    const responses = [];
    for (let attempt = 0; attempt < 121; attempt += 1) responses.push(await GET(makeRequest()));
    expect(responses.slice(0, 120).every(response => response.status === 200)).toBe(true);
    expect(responses[120].status).toBe(429);
    expect(Number(responses[120].headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('returns unavailable when FreeBusy fails instead of returning open slots', async () => {
    vi.stubEnv('BOOKING_MODE', 'production');
    const weekday = String(new Date('2027-02-01T12:00:00-03:00').getDay());
    mocks.getSupabase.mockReturnValue({ rpc: vi.fn().mockResolvedValue({ data: [], error: null }), from: (table: string) => table === 'mentor_settings'
      ? { select: () => ({ limit: () => ({ single: async () => ({ data: { availability: { [weekday]: ['09:00-12:00'] }, availability_overrides: {}, blocked_dates: [], session_buffer_minutes: 0 }, error: null }) }) }) }
      : { select: () => ({ eq: () => ({ gte: () => ({ lt: async () => ({ data: [], error: null }) }) }) }) } });
    mocks.getCalendarClient.mockResolvedValue({ freebusy: { query: vi.fn().mockRejectedValue(new Error('provider error')) } });
    const response = await GET(new NextRequest('https://agenda.test/api/availability?date=2027-02-01', { headers: { 'x-forwarded-for': '198.51.100.95' } }));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'Availability temporarily unavailable.' });
  });

  it('hides slots held by pending reservations even before Calendar has an event', async () => {
    vi.stubEnv('BOOKING_MODE', 'production');
    vi.stubEnv('GOOGLE_CALENDAR_ID', 'primary');
    const statuses = vi.fn(() => ({ lt: () => ({ gt: async () => ({ data: [{ start_at: '2027-02-01T12:00:00Z', end_at: '2027-02-01T13:00:00Z' }], error: null, count: 1 }) }) }));
    mocks.getSupabase.mockReturnValue({
      rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
      from: (table: string) => table === 'mentor_settings'
        ? { select: () => ({ limit: () => ({ single: async () => ({ data: { availability: { '1': ['09:00-11:00'] }, session_buffer_minutes: 0 }, error: null }) }) }) }
        : { select: () => ({ in: statuses }) },
    });
    mocks.getCalendarClient.mockResolvedValue({ freebusy: { query: vi.fn().mockResolvedValue({ data: { calendars: { primary: { busy: [] } } } }) } });
    const response = await GET(new NextRequest('https://agenda.test/api/availability?date=2027-02-01', { headers: { 'x-forwarded-for': '198.51.100.96' } }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ mode: 'production', slots: ['10:00'] });
    expect(statuses).toHaveBeenCalledWith('status', ['pending', 'confirmed']);
  });
});
