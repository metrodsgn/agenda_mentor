import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => {
  const oauth = {
    generateAuthUrl: vi.fn(() => 'https://accounts.google.test/oauth'),
    getToken: vi.fn(async () => ({ tokens: { refresh_token: 'refresh-token', scope: 'calendar.readonly' } })),
    setCredentials: vi.fn(),
  };
  const upsert = vi.fn(async () => ({ error: null }));
  const maybeSingle = vi.fn(async () => ({ data: { connected_email: 'mentor@example.com' }, error: null }));
  const getGoogleOAuth = vi.fn(() => oauth);
  const getCalendarClient = vi.fn();
  const getSupabase = vi.fn(() => ({
    from: vi.fn(() => ({
      select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle })) })),
      upsert,
    })),
  }));
  const userinfoGet = vi.fn(async () => ({ data: { email: 'mentor@example.com' } }));
  return { oauth, upsert, maybeSingle, getGoogleOAuth, getCalendarClient, getSupabase, userinfoGet };
});

vi.mock('@/lib/admin-auth', () => ({
  hasAdminSession: (request: NextRequest) => request.cookies.get('mentoria_admin')?.value === 'valid',
  getPublicAppUrl: (path: string) => process.env.APP_URL ? new URL(path, process.env.APP_URL) : null,
}));

vi.mock('@/lib/integrations', () => ({
  getGoogleOAuth: mocks.getGoogleOAuth,
  getCalendarClient: mocks.getCalendarClient,
  getSupabase: mocks.getSupabase,
  encryptToken: (token: string) => `encrypted:${token}`,
  isGoogleCalendarConfigured: () => Boolean(
    process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.GOOGLE_REDIRECT_URI &&
    process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY && /^[0-9a-f]{64}$/i.test(process.env.GOOGLE_TOKEN_ENCRYPTION_KEY || '')
  ),
}));

vi.mock('googleapis', () => ({
  google: { oauth2: () => ({ userinfo: { get: mocks.userinfoGet } }) },
}));

import { GET as getStatus } from './status/route';
import { GET as startOAuth } from './start/route';
import { GET as completeOAuth } from './callback/route';
import { POST as createBooking } from '../bookings/route';

const request = (path: string, authenticated = true) => new NextRequest(`https://agenda.test${path}`, {
  headers: { cookie: authenticated ? 'mentoria_admin=valid' : '' },
});

describe('Google Calendar OAuth in demo mode', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.BOOKING_MODE = 'demo';
    process.env.APP_URL = 'https://agenda.metrodesign.com.br';
    process.env.GOOGLE_CLIENT_ID = 'test-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
    process.env.GOOGLE_REDIRECT_URI = 'https://agenda.test/api/google/callback';
    process.env.SUPABASE_URL = 'https://supabase.test';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
    process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = 'a'.repeat(64);
  });

  it('reports the integration configured and stores the callback token encrypted while bookings stay in demo', async () => {
    const status = await getStatus(request('/api/google/status'));
    expect(await status.json()).toMatchObject({ configured: true, connected: true, email: 'mentor@example.com' });

    const start = await startOAuth(request('/api/google/start'));
    expect(start.status).toBe(307);
    const state = start.cookies.get('google_oauth_state')?.value;
    expect(state).toMatch(/^[0-9a-f]{64}$/);

    const callback = await completeOAuth(new NextRequest(`http://127.0.0.1:3100/api/google/callback?code=authorization-code&state=${state}`, {
      headers: { cookie: `mentoria_admin=valid; google_oauth_state=${state}` },
    }));
    expect(callback.headers.get('location')).toBe('https://agenda.metrodesign.com.br/admin?connected=1');
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({ encrypted_refresh_token: 'encrypted:refresh-token' }));

    const bookingResponse = await createBooking(new NextRequest('https://agenda.test/api/bookings', { method: 'POST', body: '{}' }));
    expect(bookingResponse.status).toBe(503);
    expect(await bookingResponse.json()).toMatchObject({ error: 'Demonstração ativa: reservas reais estão desabilitadas.' });
  });

  it('denies status, start and callback requests without an admin session', async () => {
    expect((await getStatus(request('/api/google/status', false))).status).toBe(401);
    expect((await startOAuth(request('/api/google/start', false))).status).toBe(401);
    expect((await completeOAuth(request('/api/google/callback?code=code&state=state', false))).status).toBe(401);
  });

  it('rejects a callback with an invalid CSRF state', async () => {
    const response = await completeOAuth(new NextRequest('https://agenda.test/api/google/callback?code=code&state=wrong', {
      headers: { cookie: 'mentoria_admin=valid; google_oauth_state=expected' },
    }));
    expect(response.status).toBe(400);
    expect(mocks.getGoogleOAuth).not.toHaveBeenCalled();
  });
});
