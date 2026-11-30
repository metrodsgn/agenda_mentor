import { createHmac, timingSafeEqual } from 'node:crypto';
import type { NextRequest } from 'next/server';

const COOKIE = 'mentoria_admin';
const mac = (data: string) => createHmac('sha256', process.env.ADMIN_SESSION_SECRET || '').update(data).digest('base64url');
export function issueAdminSession() { const payload = `${Date.now() + 8 * 60 * 60 * 1000}`; return `${payload}.${mac(payload)}`; }
export function hasAdminSession(request: NextRequest) {
  const secret = process.env.ADMIN_SESSION_SECRET;
  const token = request.cookies.get(COOKIE)?.value || '';
  if (!secret || !token) return false;
  const [expiry, signature] = token.split('.');
  if (!expiry || !signature || Number(expiry) < Date.now()) return false;
  const expected = mac(expiry);
  return signature.length === expected.length && timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}
export function hasSameOrigin(request: NextRequest) {
  const origin = request.headers.get('origin');
  return origin !== null && origin === request.nextUrl.origin;
}
export { COOKIE };
