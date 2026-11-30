import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const integrations = vi.hoisted(() => ({ getCalendarClient: vi.fn(), getSupabase: vi.fn() }));
vi.mock('@/lib/integrations', () => integrations);

import { POST } from './route';

describe('booking route in demo mode', () => {
  beforeEach(() => {
    vi.stubEnv('BOOKING_MODE', 'demo');
    integrations.getCalendarClient.mockReset();
    integrations.getSupabase.mockReset();
  });

  it('keeps real booking writes blocked without calling external integrations', async () => {
    const response = await POST(new NextRequest('https://agenda.test/api/bookings', {
      method: 'POST',
      headers: { 'x-forwarded-for': '198.51.100.42', 'content-type': 'application/json' },
      body: '{}',
    }));
    expect(response.status).toBe(503);
    expect(integrations.getCalendarClient).not.toHaveBeenCalled();
    expect(integrations.getSupabase).not.toHaveBeenCalled();
  });

  it('limits public booking requests to five per ten minutes per forwarded client IP', async () => {
    const makeRequest = () => new NextRequest('https://agenda.test/api/bookings', {
      method: 'POST',
      headers: { 'x-forwarded-for': '203.0.113.7, 198.51.100.43', 'content-type': 'application/json' },
      body: '{}',
    });
    const responses = [];
    for (let attempt = 0; attempt < 6; attempt += 1) responses.push(await POST(makeRequest()));
    expect(responses.slice(0, 5).every(response => response.status === 503)).toBe(true);
    expect(responses[5].status).toBe(429);
    expect(Number(responses[5].headers.get('retry-after'))).toBeGreaterThan(0);
  });
});
