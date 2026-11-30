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

  it('limits availability requests to thirty per ten minutes per IP', async () => {
    vi.stubEnv('BOOKING_MODE', 'demo');
    const makeRequest = () => new NextRequest('https://agenda.test/api/availability?date=2027-02-01', { headers: { 'x-forwarded-for': '203.0.113.8, 198.51.100.94' } });
    const responses = [];
    for (let attempt = 0; attempt < 31; attempt += 1) responses.push(await GET(makeRequest()));
    expect(responses.slice(0, 30).every(response => response.status === 200)).toBe(true);
    expect(responses[30].status).toBe(429);
    expect(Number(responses[30].headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('returns unavailable when FreeBusy fails instead of returning open slots', async () => {
    vi.stubEnv('BOOKING_MODE', 'production');
    const weekday = String(new Date('2027-02-01T12:00:00-03:00').getDay());
    mocks.getSupabase.mockReturnValue({ from: (table: string) => table === 'mentor_settings'
      ? { select: () => ({ limit: () => ({ single: async () => ({ data: { availability: { [weekday]: ['09:00-12:00'] }, availability_overrides: {}, blocked_dates: [], session_buffer_minutes: 0 }, error: null }) }) }) }
      : { select: () => ({ eq: () => ({ gte: () => ({ lt: async () => ({ data: [], error: null }) }) }) }) } });
    mocks.getCalendarClient.mockResolvedValue({ freebusy: { query: vi.fn().mockRejectedValue(new Error('provider error')) } });
    const response = await GET(new NextRequest('https://agenda.test/api/availability?date=2027-02-01', { headers: { 'x-forwarded-for': '198.51.100.95' } }));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'Availability temporarily unavailable.' });
  });
});
