import { createHmac, timingSafeEqual } from 'node:crypto';
import type { NextRequest } from 'next/server';

const COOKIE = 'mentoria_admin';
const mac = (data: string) => createHmac('sha256', process.env.ADMIN_SESSION_SECRET || '').update(data).digest('base64url');
export function issueAdminSession() { const payload = `${Date.now() + 8 * 60 * 60 * 1000}`; return `${payload}.${mac(payload)}`; }
function getTrustedAppUrl() {
  const appUrl = process.env.APP_URL;
  if (!appUrl) return null;
  try {
    const url = new URL(appUrl);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}
export function hasAdminSession(request: NextRequest) {
  const secret = process.env.ADMIN_SESSION_SECRET;
  const token = request.cookies.get(COOKIE)?.value || '';
  if (!secret || !token) return false;
  const parts = token.split('.');
  const [expiry, signature] = parts;
  const expiresAt = Number(expiry);
  const now = Date.now();
  if (parts.length !== 2 || !expiry || !signature || !/^[A-Za-z0-9_-]{43}$/.test(signature) || !Number.isSafeInteger(expiresAt) || expiresAt <= now || expiresAt > now + 8 * 60 * 60 * 1000) return false;
  const expected = mac(expiry);
  return signature.length === expected.length && timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}
export function hasSameOrigin(request: NextRequest) {
  const origin = request.headers.get('origin');
  const appUrl = getTrustedAppUrl();
  if (!origin || !appUrl) return false;
  try {
    const requestOrigin = new URL(origin);
    return requestOrigin.origin === origin && requestOrigin.origin === appUrl.origin;
  } catch {
    return false;
  }
}
export function getPublicAppUrl(path: string) {
  const appUrl = getTrustedAppUrl();
  return appUrl ? new URL(path, appUrl) : null;
}
export { COOKIE };
