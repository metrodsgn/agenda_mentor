import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { COOKIE, issueAdminSession } from './admin-auth';
import { BOOKING_TEST_COOKIE, BOOKING_TEST_TTL_SECONDS, getBookingTestConfig, hasBookingTestAuthorization, issueBookingTestAuthorization } from './booking-test';
import { POST as authorize } from '@/app/api/admin/booking-test/route';
import { POST as logout } from '@/app/api/admin/logout/route';
import { GET as mode } from '@/app/api/booking-mode/route';

vi.mock('next/server', async importOriginal => {
  const actual = await importOriginal<typeof import('next/server')>();
  return { ...actual, connection: vi.fn().mockResolvedValue(undefined) };
});

const request = (cookie = '', origin = 'https://agenda.test') => new NextRequest('http://127.0.0.1:3100/api/admin/booking-test', {
  method: 'POST', headers: { cookie, origin },
});

describe('temporary administrative booking test authorization', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'));
    vi.stubEnv('BOOKING_TEST_EMAIL', ' Authorized@Example.Test ');
    vi.stubEnv('BOOKING_MODE', 'production');
    vi.stubEnv('APP_URL', 'https://agenda.test');
    vi.stubEnv('ADMIN_SESSION_SECRET', 'a-test-session-secret-at-least-32-characters');
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

  it('normalizes the configured email and exposes only a boolean public mode flag', async () => {
    expect(getBookingTestConfig()).toEqual({ enabled: true, email: 'authorized@example.test' });
    const response = await mode();
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ testMode: true });
  });

  it('issues an HttpOnly, Secure, Lax cookie for fifteen minutes to an authenticated same-origin admin', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const adminCookie = `${COOKIE}=${issueAdminSession()}`;
    const response = authorize(request(adminCookie));
    expect(response.status).toBe(200);
    const grant = response.cookies.get(BOOKING_TEST_COOKIE);
    expect(grant).toMatchObject({ httpOnly: true, secure: true, sameSite: 'lax', maxAge: BOOKING_TEST_TTL_SECONDS, path: '/' });
    expect(await response.json()).toEqual({ ok: true });
    expect(hasBookingTestAuthorization(request(`${adminCookie}; ${BOOKING_TEST_COOKIE}=${grant?.value}`))).toBe(true);
  });

  it('rejects unauthenticated sessions and cross-origin or missing-origin grants', () => {
    expect(authorize(request()).status).toBe(401);
    expect(authorize(request(`${COOKIE}=invalid`)).status).toBe(401);
    expect(authorize(request(`${COOKIE}=123.${'é'.repeat(43)}`)).status).toBe(401);
    const adminCookie = `${COOKIE}=${issueAdminSession()}`;
    expect(authorize(request(adminCookie, 'https://attacker.test')).status).toBe(403);
    expect(authorize(request(adminCookie, '')).status).toBe(403);
  });

  it('rejects a missing, tampered or expired grant and requires the admin session to remain present', () => {
    const adminCookie = `${COOKIE}=${issueAdminSession()}`;
    const grant = issueBookingTestAuthorization(request(adminCookie))!;
    const cookies = `${adminCookie}; ${BOOKING_TEST_COOKIE}=${grant}`;
    expect(hasBookingTestAuthorization(request(adminCookie))).toBe(false);
    expect(hasBookingTestAuthorization(request(`${BOOKING_TEST_COOKIE}=${grant}`))).toBe(false);
    expect(hasBookingTestAuthorization(request(`${cookies}tampered`))).toBe(false);
    expect(hasBookingTestAuthorization(request(cookies))).toBe(true);
    vi.advanceTimersByTime(BOOKING_TEST_TTL_SECONDS * 1000);
    expect(hasBookingTestAuthorization(request(cookies))).toBe(false);
  });

  it('binds a grant to the current session and configured email', () => {
    const adminCookie = `${COOKIE}=${issueAdminSession()}`;
    const grant = issueBookingTestAuthorization(request(adminCookie))!;
    vi.advanceTimersByTime(1);
    const anotherAdmin = `${COOKIE}=${issueAdminSession()}`;
    expect(hasBookingTestAuthorization(request(`${anotherAdmin}; ${BOOKING_TEST_COOKIE}=${grant}`))).toBe(false);
    vi.stubEnv('BOOKING_TEST_EMAIL', 'another@example.test');
    expect(hasBookingTestAuthorization(request(`${adminCookie}; ${BOOKING_TEST_COOKIE}=${grant}`))).toBe(false);
  });

  it('clears both cookies on logout', async () => {
    const response = await logout(request(`${COOKIE}=${issueAdminSession()}`));
    expect(response.cookies.get(COOKIE)?.value).toBe('');
    expect(response.cookies.get(BOOKING_TEST_COOKIE)?.value).toBe('');
  });

  it('does not enable real booking authorization in demo or when the email is empty', () => {
    const adminCookie = `${COOKIE}=${issueAdminSession()}`;
    vi.stubEnv('BOOKING_MODE', 'demo');
    expect(authorize(request(adminCookie)).status).toBe(409);
    vi.stubEnv('BOOKING_MODE', 'production');
    vi.stubEnv('BOOKING_TEST_EMAIL', ' ');
    expect(getBookingTestConfig().enabled).toBe(false);
    expect(authorize(request(adminCookie)).status).toBe(409);
  });

  it('fails closed if a nonempty test email is invalid', () => {
    vi.stubEnv('BOOKING_TEST_EMAIL', 'invalid-value');
    expect(getBookingTestConfig()).toEqual({ enabled: true, email: null });
    expect(authorize(request(`${COOKIE}=${issueAdminSession()}`)).status).toBe(503);
  });
});
