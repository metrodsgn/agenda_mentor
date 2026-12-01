import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { COOKIE, hasAdminSession } from './admin-auth';

export const BOOKING_TEST_COOKIE = 'mentoria_booking_test';
export const BOOKING_TEST_TTL_SECONDS = 15 * 60;

export function getBookingTestConfig() {
  const value = process.env.BOOKING_TEST_EMAIL?.trim() || '';
  const parsed = z.string().email().safeParse(value);
  return { enabled: Boolean(value), email: parsed.success ? parsed.data.toLowerCase() : null };
}

function sign(payload: string) {
  return createHmac('sha256', process.env.ADMIN_SESSION_SECRET || '').update(`booking-test:${payload}`).digest('base64url');
}

function sessionBinding(request: NextRequest) {
  return createHash('sha256').update(request.cookies.get(COOKIE)?.value || '').digest('hex');
}

export function issueBookingTestAuthorization(request: NextRequest) {
  const config = getBookingTestConfig();
  if (!config.enabled || !config.email || !hasAdminSession(request) || (process.env.ADMIN_SESSION_SECRET?.length || 0) < 32) return null;
  const payload = Buffer.from(JSON.stringify({
    email: config.email,
    session: sessionBinding(request),
    expiresAt: Date.now() + BOOKING_TEST_TTL_SECONDS * 1000,
  })).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

export function hasBookingTestAuthorization(request: NextRequest) {
  const config = getBookingTestConfig();
  if (!config.email || !hasAdminSession(request) || (process.env.ADMIN_SESSION_SECRET?.length || 0) < 32) return false;
  const token = request.cookies.get(BOOKING_TEST_COOKIE)?.value || '';
  if (!token || token.length > 2048) return false;
  const parts = token.split('.');
  const [payload, signature] = parts;
  if (parts.length !== 2 || !payload || !signature || !/^[A-Za-z0-9_-]{43}$/.test(signature)) return false;
  const expected = sign(payload);
  if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return false;
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    const now = Date.now();
    return claims.email === config.email && claims.session === sessionBinding(request)
      && Number.isSafeInteger(claims.expiresAt) && claims.expiresAt > now
      && claims.expiresAt <= now + BOOKING_TEST_TTL_SECONDS * 1000;
  } catch {
    return false;
  }
}
