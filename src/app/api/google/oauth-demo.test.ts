import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => {
  const oauth = {
    generateAuthUrl: vi.fn(() => 'https://accounts.google.test/oauth'),
    getToken: vi.fn(async () => ({ tokens: { refresh_token: 'refresh-token', scope: 'calendar.readonly' } })),
    setCredentials: vi.fn(),
    revokeToken: vi.fn(async () => ({})),
  };
  const upsert = vi.fn(async () => ({ error: null }));
  const maybeSingle = vi.fn(async () => ({ data: { connected_email: 'mentor@example.com', encrypted_refresh_token: 'encrypted:refresh-token' }, error: null }));
  const getGoogleOAuth = vi.fn(() => oauth);
  const getCalendarClient = vi.fn(async () => ({ calendars: { get: vi.fn(async () => ({ data: {} })) } }));
  const rpc = vi.fn(async (name: string): Promise<{ data: { status: string; token?: string } | boolean; error: null }> => {
    if (name === 'begin_google_calendar_account_change_v2') return { data: { status: 'ok', token: 'operation-token-1' }, error: null };
    if (name === 'complete_google_calendar_account_change' || name === 'disconnect_google_calendar_account') return { data: true, error: null };
    return { data: true, error: null };
  });
  const calendarGet = vi.fn(async () => ({ data: {} }));
  const from = vi.fn(() => ({
    select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle })) })),
    upsert,
    delete: vi.fn(() => ({ eq: vi.fn(async () => ({ error: null })) })),
  }));
  const getSupabase = vi.fn(() => ({
    from,
    rpc,
  }));
  const userinfoGet = vi.fn(async () => ({ data: { email: 'mentor@example.com' } }));
  return { oauth, upsert, maybeSingle, getGoogleOAuth, getCalendarClient, getSupabase, userinfoGet, rpc, calendarGet, from };
});

vi.mock('@/lib/admin-auth', () => ({
  hasAdminSession: (request: NextRequest) => request.cookies.get('mentoria_admin')?.value === 'valid',
  hasSameOrigin: (request: NextRequest) => request.headers.get('origin') === 'https://agenda.metrodesign.com.br',
  getPublicAppUrl: (path: string) => process.env.APP_URL ? new URL(path, process.env.APP_URL) : null,
}));

vi.mock('@/lib/integrations', () => ({
  getGoogleOAuth: mocks.getGoogleOAuth,
  getCalendarClient: mocks.getCalendarClient,
  getSupabase: mocks.getSupabase,
  encryptToken: (token: string) => `encrypted:${token}`,
  decryptToken: (token: string) => token.replace('encrypted:', ''),
  isGoogleCalendarConfigured: () => Boolean(
    process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.GOOGLE_REDIRECT_URI &&
    process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY && /^[0-9a-f]{64}$/i.test(process.env.GOOGLE_TOKEN_ENCRYPTION_KEY || '')
  ),
}));

vi.mock('googleapis', () => ({
  google: { oauth2: () => ({ userinfo: { get: mocks.userinfoGet } }), calendar: () => ({ calendars: { get: mocks.calendarGet } }) },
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
    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === 'begin_google_calendar_account_change_v2') return { data: { status: 'ok', token: 'operation-token-1' }, error: null };
      if (name === 'complete_google_calendar_account_change' || name === 'disconnect_google_calendar_account') return { data: true, error: null };
      return { data: true, error: null };
    });
    mocks.getCalendarClient.mockResolvedValue({ calendars: { get: vi.fn(async () => ({ data: {} })) } });
    mocks.calendarGet.mockResolvedValue({ data: {} });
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
    expect(mocks.rpc).toHaveBeenCalledWith('complete_google_calendar_account_change', expect.objectContaining({ p_encrypted_refresh_token: 'encrypted:refresh-token', p_operation_token: 'operation-token-1' }));

    const bookingResponse = await createBooking(new NextRequest('https://agenda.test/api/bookings', { method: 'POST', body: '{}' }));
    expect(bookingResponse.status).toBe(503);
    expect(await bookingResponse.json()).toMatchObject({ error: 'Demonstração ativa: solicitações reais estão desabilitadas.' });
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

  it('does not overwrite the existing account when the database blocks a switch due to reservations', async () => {
    mocks.rpc.mockResolvedValue({ data: { status: 'reservations' }, error: null });
    const response = await completeOAuth(new NextRequest('https://agenda.test/api/google/callback?code=code&state=valid', {
      headers: { cookie: 'mentoria_admin=valid; google_oauth_state=valid' },
    }));
    expect(response.headers.get('location')).toBe('https://agenda.metrodesign.com.br/admin?calendar=reservations');
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('requires a same-origin authenticated disconnect and never touches event or booking tables', async () => {
    const { POST } = await import('./disconnect/route');
    const denied = await POST(new NextRequest('https://agenda.test/api/google/disconnect', { method: 'POST', headers: { cookie: 'mentoria_admin=valid', origin: 'https://evil.test' } }));
    expect(denied.status).toBe(403);
    const deniedSession = await POST(new NextRequest('https://agenda.test/api/google/disconnect', { method: 'POST' }));
    expect(deniedSession.status).toBe(401);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('does not replace a token when the new Google calendar cannot be validated', async () => {
    mocks.calendarGet.mockRejectedValueOnce(new Error('calendar access denied'));
    const response = await completeOAuth(new NextRequest('https://agenda.test/api/google/callback?code=code&state=valid', {
      headers: { cookie: 'mentoria_admin=valid; google_oauth_state=valid' },
    }));
    expect(response.status).toBe(502);
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('refuses an expired or superseded OAuth operation and releases only its own token', async () => {
    mocks.rpc
      .mockResolvedValueOnce({ data: { status: 'ok', token: 'expired-operation' }, error: null })
      .mockResolvedValueOnce({ data: false, error: null })
      .mockResolvedValueOnce({ data: false, error: null });
    const response = await completeOAuth(new NextRequest('https://agenda.test/api/google/callback?code=code&state=valid', {
      headers: { cookie: 'mentoria_admin=valid; google_oauth_state=valid' },
    }));
    expect(response.status).toBe(502);
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, 'complete_google_calendar_account_change', expect.objectContaining({ p_operation_token: 'expired-operation' }));
    expect(mocks.rpc).toHaveBeenNthCalledWith(3, 'end_google_calendar_account_change_v2', { p_operation_token: 'expired-operation' });
    expect(mocks.oauth.revokeToken).not.toHaveBeenCalled();
  });

  it('serializes concurrent account changes so only the lock owner can update the token', async () => {
    let beginCount = 0;
    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === 'begin_google_calendar_account_change_v2') {
        beginCount += 1;
        return beginCount === 1
          ? { data: { status: 'ok', token: 'owner-operation' }, error: null }
          : { data: { status: 'locked' }, error: null };
      }
      if (name === 'complete_google_calendar_account_change') return { data: true, error: null };
      return { data: true, error: null };
    });
    const firstRequest = new NextRequest('https://agenda.test/api/google/callback?code=code-one&state=state-one', { headers: { cookie: 'mentoria_admin=valid; google_oauth_state=state-one' } });
    const secondRequest = new NextRequest('https://agenda.test/api/google/callback?code=code-two&state=state-two', { headers: { cookie: 'mentoria_admin=valid; google_oauth_state=state-two' } });
    const [first, second] = await Promise.all([completeOAuth(firstRequest), completeOAuth(secondRequest)]);
    expect(first.headers.get('location')).toBe('https://agenda.metrodesign.com.br/admin?connected=1');
    expect(second.headers.get('location')).toBe('https://agenda.metrodesign.com.br/admin?calendar=error');
    expect(mocks.rpc.mock.calls.filter(([name]) => name === 'complete_google_calendar_account_change')).toHaveLength(1);
    expect(mocks.rpc).toHaveBeenCalledWith('end_google_calendar_account_change_v2', { p_operation_token: 'owner-operation' });
  });

  it('revokes the previous grant before releasing ownership so a newer connection cannot be affected', async () => {
    mocks.userinfoGet.mockResolvedValueOnce({ data: { email: 'new-account@example.com' } });
    const response = await completeOAuth(new NextRequest('https://agenda.test/api/google/callback?code=code&state=valid', {
      headers: { cookie: 'mentoria_admin=valid; google_oauth_state=valid' },
    }));
    expect(response.headers.get('location')).toBe('https://agenda.metrodesign.com.br/admin?connected=1');
    expect(mocks.oauth.revokeToken).toHaveBeenCalledWith('refresh-token');
    const releaseOrder = mocks.rpc.mock.invocationCallOrder[mocks.rpc.mock.calls.findIndex(([name]) => name === 'end_google_calendar_account_change_v2')];
    expect(mocks.oauth.revokeToken.mock.invocationCallOrder[0]).toBeLessThan(releaseOrder);
  });

  it('reports an expired authorization and offers reauthorization without exposing credentials', async () => {
    mocks.getCalendarClient.mockRejectedValueOnce(new Error('invalid_grant'));
    const response = await getStatus(request('/api/google/status'));
    const body = await response.json();
    expect(body).toMatchObject({ configured: true, connected: false, state: 'reauthorization_required', email: 'mentor@example.com' });
    expect(JSON.stringify(body)).not.toContain('refresh-token');
  });

  it('blocks disconnect when reservations exist, and revokes the token only after safe deletion', async () => {
    const { POST } = await import('./disconnect/route');
    mocks.rpc.mockResolvedValueOnce({ data: { status: 'reservations' }, error: null });
    const blocked = await POST(new NextRequest('https://agenda.test/api/google/disconnect', { method: 'POST', headers: { cookie: 'mentoria_admin=valid', origin: 'https://agenda.metrodesign.com.br' } }));
    expect(blocked.status).toBe(409);
    expect(mocks.oauth.revokeToken).not.toHaveBeenCalled();

    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === 'begin_google_calendar_account_change_v2') return { data: { status: 'ok', token: 'operation-token-1' }, error: null };
      if (name === 'disconnect_google_calendar_account') return { data: true, error: null };
      return { data: true, error: null };
    });
    const response = await POST(new NextRequest('https://agenda.test/api/google/disconnect', { method: 'POST', headers: { cookie: 'mentoria_admin=valid', origin: 'https://agenda.metrodesign.com.br' } }));
    expect(response.status).toBe(200);
    expect(mocks.oauth.revokeToken).toHaveBeenCalledWith('refresh-token');
    expect(mocks.rpc).toHaveBeenCalledWith('disconnect_google_calendar_account', { p_operation_token: 'operation-token-1' });
    expect(mocks.rpc).toHaveBeenCalledWith('end_google_calendar_account_change_v2', { p_operation_token: 'operation-token-1' });
    expect(mocks.oauth.revokeToken.mock.invocationCallOrder[0]).toBeLessThan(mocks.rpc.mock.invocationCallOrder[mocks.rpc.mock.calls.findIndex(([name]) => name === 'end_google_calendar_account_change_v2')]);
    expect(mocks.from).toHaveBeenCalledTimes(1);
    expect(mocks.from).toHaveBeenCalledWith('google_oauth_tokens');
    expect(mocks.from).not.toHaveBeenCalledWith('bookings');
  });

  it('does not delete or revoke a token when the disconnect lease expired or belongs to a newer operation', async () => {
    const { POST } = await import('./disconnect/route');
    mocks.rpc
      .mockResolvedValueOnce({ data: { status: 'ok', token: 'stale-operation' }, error: null })
      .mockResolvedValueOnce({ data: false, error: null })
      .mockResolvedValueOnce({ data: false, error: null });
    const response = await POST(new NextRequest('https://agenda.test/api/google/disconnect', { method: 'POST', headers: { cookie: 'mentoria_admin=valid', origin: 'https://agenda.metrodesign.com.br' } }));
    expect(response.status).toBe(409);
    expect(mocks.rpc).toHaveBeenCalledWith('disconnect_google_calendar_account', { p_operation_token: 'stale-operation' });
    expect(mocks.rpc).toHaveBeenCalledWith('end_google_calendar_account_change_v2', { p_operation_token: 'stale-operation' });
    expect(mocks.oauth.revokeToken).not.toHaveBeenCalled();
  });
});
