import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { COOKIE, hasSameOrigin, issueAdminSession } from '@/lib/admin-auth';

export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: 'Forbidden.' }, { status: 403 });
  const expected = process.env.ADMIN_PASSWORD;
  const secret = process.env.ADMIN_SESSION_SECRET;
  if (!expected || !secret || secret.length < 32) return NextResponse.json({ error: 'Configure ADMIN_PASSWORD e ADMIN_SESSION_SECRET.' }, { status: 503 });
  const body = await request.json().catch(() => ({}));
  const password = typeof body.password === 'string' ? body.password : '';
  const a = Buffer.from(password); const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return NextResponse.json({ error: 'Senha incorreta.' }, { status: 401 });
  const response = NextResponse.json({ ok: true });
  response.cookies.set(COOKIE, issueAdminSession(), { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', maxAge: 8 * 60 * 60, path: '/' });
  return response;
}
