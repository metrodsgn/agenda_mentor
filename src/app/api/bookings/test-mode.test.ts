import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { COOKIE, issueAdminSession } from '@/lib/admin-auth';
import { BOOKING_TEST_COOKIE, issueBookingTestAuthorization } from '@/lib/booking-test';

const integrations = vi.hoisted(() => ({ getCalendarClient: vi.fn(), getSupabase: vi.fn() }));
vi.mock('@/lib/integrations', () => integrations);
import { POST } from './route';

const input = {
  idempotencyKey: '123e4567-e89b-42d3-a456-426614174000', date: '2027-12-01', time: '09:00',
  format: 'online', priority1: 'valor', priority2: 'branding', fullName: 'Pessoa Teste',
  startup: 'Startup Teste', email: 'authorized@example.test', whatsapp: '+55 85999999999', privacy: true,
};
let nextIp = 150;
function request(email: string, cookie = '', origin = 'https://agenda.test') {
  return new NextRequest('http://127.0.0.1:3100/api/bookings', {
    method: 'POST', headers: { cookie, origin, 'x-forwarded-for': `198.51.100.${nextIp++}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ...input, email }),
  });
}
function authorizedCookies() {
  const adminCookie = `${COOKIE}=${issueAdminSession()}`;
  const grant = issueBookingTestAuthorization(request(input.email, adminCookie));
  return `${adminCookie}; ${BOOKING_TEST_COOKIE}=${grant}`;
}

describe('server enforcement of controlled booking tests', () => {
  beforeEach(() => {
    vi.stubEnv('BOOKING_MODE', 'production');
    vi.stubEnv('BOOKING_TEST_EMAIL', input.email);
    vi.stubEnv('ADMIN_SESSION_SECRET', 'a-test-session-secret-at-least-32-characters');
    vi.stubEnv('APP_URL', 'https://agenda.test');
    integrations.getSupabase.mockReset();
    integrations.getCalendarClient.mockReset();
  });
  afterEach(() => {
    expect(integrations.getSupabase).not.toHaveBeenCalled();
    expect(integrations.getCalendarClient).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });

  it('rejects the authorized email without an administrative session', async () => {
    expect((await POST(request(input.email))).status).toBe(403);
  });

  it('rejects the authorized email with an admin session but no explicit test grant', async () => {
    expect((await POST(request(input.email, `${COOKIE}=${issueAdminSession()}`))).status).toBe(403);
  });

  it('rejects another email despite a valid session and test grant', async () => {
    expect((await POST(request('another@example.test', authorizedCookies()))).status).toBe(403);
  });

  it.each(['https://attacker.test', ''])('rejects a mutation from origin %s despite valid cookies', async origin => {
    expect((await POST(request(input.email, authorizedCookies(), origin))).status).toBe(403);
  });

  it('keeps real bookings blocked in demo despite a valid grant and matching email', async () => {
    const cookies = authorizedCookies();
    vi.stubEnv('BOOKING_MODE', 'demo');
    expect((await POST(request(input.email, cookies))).status).toBe(503);
  });

  it('fails closed on an invalid nonempty test email', async () => {
    vi.stubEnv('BOOKING_TEST_EMAIL', 'invalid-value');
    expect((await POST(request(input.email))).status).toBe(503);
  });
});
