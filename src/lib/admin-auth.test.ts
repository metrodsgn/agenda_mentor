import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { COOKIE, hasAdminSession, hasSameOrigin, issueAdminSession } from './admin-auth';
import { POST as login } from '@/app/api/admin/login/route';

describe('admin session and CSRF protections', () => {
  beforeEach(() => {
    process.env.ADMIN_SESSION_SECRET = 'session-secret-for-tests-32-chars';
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

  it('accepts only same-origin mutation requests', () => {
    const sameOrigin = new NextRequest('https://agenda.test/api/admin/settings', { headers: { origin: 'https://agenda.test' } });
    const foreignOrigin = new NextRequest('https://agenda.test/api/admin/settings', { headers: { origin: 'https://attacker.test' } });
    const missingOrigin = new NextRequest('https://agenda.test/api/admin/settings');

    expect(hasSameOrigin(sameOrigin)).toBe(true);
    expect(hasSameOrigin(foreignOrigin)).toBe(false);
    expect(hasSameOrigin(missingOrigin)).toBe(false);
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
});
