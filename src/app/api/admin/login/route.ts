import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { COOKIE, hasSameOrigin, issueAdminSession } from '@/lib/admin-auth';
import { checkRequestRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { readJsonBody } from '@/lib/request-body';

export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: 'Forbidden.' }, { status: 403 });
  const limited = rateLimitResponse(checkRequestRateLimit(request, 'admin-login', 5, 15 * 60 * 1000));
  if (limited) return limited;
  const expected = process.env.ADMIN_PASSWORD;
  const secret = process.env.ADMIN_SESSION_SECRET;
  if (!expected || !secret || secret.length < 32) return NextResponse.json({ error: 'Configure ADMIN_PASSWORD e ADMIN_SESSION_SECRET.' }, { status: 503 });
  const bodyResult = await readJsonBody(request, 1024);
  if (!bodyResult.ok) return NextResponse.json({ error: bodyResult.reason === 'too-large' ? 'Requisição muito grande.' : 'Requisição inválida.' }, { status: bodyResult.reason === 'too-large' ? 413 : 400 });
  const body = bodyResult.value && typeof bodyResult.value === 'object' ? bodyResult.value as Record<string, unknown> : {};
  const password = typeof body.password === 'string' ? body.password : '';
  const a = Buffer.from(password); const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return NextResponse.json({ error: 'Senha incorreta.' }, { status: 401 });
  const response = NextResponse.json({ ok: true });
  response.cookies.set(COOKIE, issueAdminSession(), { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', maxAge: 8 * 60 * 60, path: '/' });
  return response;
}
