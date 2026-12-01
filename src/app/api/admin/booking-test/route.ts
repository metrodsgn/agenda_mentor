import { NextRequest, NextResponse } from 'next/server';
import { hasAdminSession, hasSameOrigin } from '@/lib/admin-auth';
import { BOOKING_TEST_COOKIE, BOOKING_TEST_TTL_SECONDS, getBookingTestConfig, issueBookingTestAuthorization } from '@/lib/booking-test';

export function POST(request: NextRequest) {
  if (!hasAdminSession(request)) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  if (!hasSameOrigin(request)) return NextResponse.json({ error: 'Forbidden.' }, { status: 403 });
  const config = getBookingTestConfig();
  if (process.env.BOOKING_MODE !== 'production' || !config.enabled) return NextResponse.json({ error: 'O teste real não está habilitado.' }, { status: 409 });
  const token = issueBookingTestAuthorization(request);
  if (!token) return NextResponse.json({ error: 'A configuração do teste está inválida.' }, { status: 503 });
  const response = NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  response.cookies.set(BOOKING_TEST_COOKIE, token, {
    httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax',
    maxAge: BOOKING_TEST_TTL_SECONDS, path: '/',
  });
  return response;
}
