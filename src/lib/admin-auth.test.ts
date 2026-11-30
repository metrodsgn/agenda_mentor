import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import { NextRequest } from 'next/server';
import { COOKIE, getPublicAppUrl, hasAdminSession, hasSameOrigin, issueAdminSession } from './admin-auth';
import { POST as login } from '@/app/api/admin/login/route';

describe('admin session and CSRF protections', () => {
  beforeEach(() => {
    process.env.ADMIN_SESSION_SECRET = 'session-secret-for-tests-32-chars';
    vi.stubEnv('APP_URL', 'https://agenda.test/application/path');
  });

  it('accepts a valid signed admin session and rejects invalid or missing sessions', () => {
    const validToken = issueAdminSession();
    const validRequest = new NextRequest('https://agenda.test/admin', { headers: { cookie: `${COOKIE}=${validToken}` } });
    const invalidRequest = new NextRequest('https://agenda.test/admin', { headers: { cookie: `${COOKIE}=123.invalid-signature` } });
    const missingRequest = new NextRequest('https://agenda.test/admin');

    expect(hasAdminSession(validRequest)).toBe(true);
    expect(hasAdminSession(invalidRequest)).toBe(false);
    expect(hasAdminSession(missingRequest)).toBe(false);
  });

  it('rejects expired, overlong and malformed signed sessions', () => {
    const secret = process.env.ADMIN_SESSION_SECRET!;
    const sign = (payload: string) => createHmac('sha256', secret).update(payload).digest('base64url');
    const expired = `${Date.now() - 1}.${sign(String(Date.now() - 1))}`;
    const tooLong = `${Date.now() + 9 * 60 * 60 * 1000}.${sign(String(Date.now() + 9 * 60 * 60 * 1000))}`;
    const malformed = `${Date.now() + 60_000}.${sign(String(Date.now() + 60_000))}.extra`;
    for (const token of [expired, tooLong, malformed]) {
      expect(hasAdminSession(new NextRequest('https://agenda.test/admin', { headers: { cookie: `${COOKIE}=${token}` } }))).toBe(false);
    }
  });

  it('accepts only same-origin mutation requests', () => {
    const proxiedRequest = new NextRequest('http://127.0.0.1:3100/api/admin/settings', { headers: { origin: 'https://agenda.test' } });
    const maliciousOrigin = new NextRequest('http://127.0.0.1:3100/api/admin/settings', { headers: { origin: 'https://agenda.test.attacker.test' } });
    const missingOrigin = new NextRequest('http://127.0.0.1:3100/api/admin/settings');
    const invalidOrigin = new NextRequest('http://127.0.0.1:3100/api/admin/settings', { headers: { origin: 'not a URL' } });

    expect(hasSameOrigin(proxiedRequest)).toBe(true);
    expect(hasSameOrigin(maliciousOrigin)).toBe(false);
    expect(hasSameOrigin(missingOrigin)).toBe(false);
    expect(hasSameOrigin(invalidOrigin)).toBe(false);
  });

  it('rejects same-origin requests when APP_URL is missing or invalid', () => {
    const request = new NextRequest('http://127.0.0.1:3100/api/admin/settings', { headers: { origin: 'https://agenda.test' } });
    vi.stubEnv('APP_URL', '');
    expect(hasSameOrigin(request)).toBe(false);
    vi.stubEnv('APP_URL', 'https://user:password@agenda.test');
    expect(hasSameOrigin(request)).toBe(false);
  });

  it('builds OAuth return URLs from the trusted public APP_URL', () => {
    expect(getPublicAppUrl('/admin?connected=1')?.href).toBe('https://agenda.test/admin?connected=1');
    vi.stubEnv('APP_URL', 'invalid URL');
    expect(getPublicAppUrl('/admin?connected=1')).toBeNull();
  });

  it('sets the admin session cookie with Lax, HttpOnly and an eight-hour expiry', async () => {
    process.env.ADMIN_PASSWORD = 'test-admin-password';
    vi.stubEnv('NODE_ENV', 'production');
    let response: Awaited<ReturnType<typeof login>>;
    try {
      response = await login(new NextRequest('https://agenda.test/api/admin/login', {
        method: 'POST',
        headers: { origin: 'https://agenda.test', 'content-type': 'application/json' },
        body: JSON.stringify({ password: 'test-admin-password' }),
      }));
    } finally {
      vi.unstubAllEnvs();
    }

    const cookie = response.cookies.get(COOKIE);
    expect(response.status).toBe(200);
    expect(cookie?.sameSite).toBe('lax');
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.secure).toBe(true);
    expect(cookie?.maxAge).toBe(8 * 60 * 60);
    expect(hasAdminSession(new NextRequest('https://agenda.test/admin', { headers: { cookie: `${COOKIE}=${cookie?.value}` } }))).toBe(true);
  });

  it('limits administrative login attempts to five per fifteen minutes per client IP', async () => {
    process.env.ADMIN_PASSWORD = 'test-admin-password';
    process.env.ADMIN_SESSION_SECRET = 'session-secret-for-tests-32-chars';
    const makeRequest = () => new NextRequest('https://agenda.test/api/admin/login', {
      method: 'POST',
      headers: { origin: 'https://agenda.test', 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9, 198.51.100.19' },
      body: JSON.stringify({ password: 'wrong-password' }),
    });
    const responses = [];
    for (let attempt = 0; attempt < 6; attempt += 1) responses.push(await login(makeRequest()));
    expect(responses.slice(0, 5).every(response => response.status === 401)).toBe(true);
    expect(responses[5].status).toBe(429);
    expect(Number(responses[5].headers.get('retry-after'))).toBeGreaterThan(0);
  });
});
