import { isIP } from 'node:net';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

export type RateLimitScope = 'admin-login' | 'booking' | 'availability';
type Bucket = { startedAt: number; count: number; windowMs: number };
export type RateLimitResult = { allowed: true } | { allowed: false; retryAfterSeconds: number };

export const RATE_LIMIT_MAX_BUCKETS = 10_000;
const OVERFLOW_BUCKETS = 3;
const MAX_CLIENT_BUCKETS = RATE_LIMIT_MAX_BUCKETS - OVERFLOW_BUCKETS;
const buckets = new Map<string, Bucket>();
let lastPrunedAt = 0;

function normalizedIp(value: string) {
  if (isIP(value) === 4) return value.split('.').map(part => String(Number(part))).join('.');
  if (isIP(value) !== 6) return null;
  try {
    return new URL(`http://[${value}]/`).hostname.slice(1, -1).toLowerCase();
  } catch {
    return null;
  }
}

export function getClientIp(request: NextRequest) {
  // Next supplies the socket peer if the proxy did not set this header. Behind Nginx,
  // use only its rightmost appended address; never use the client-controlled left side.
  const forwardedFor = request.headers.get('x-forwarded-for');
  if (!forwardedFor || forwardedFor.length > 512) return 'unknown';
  const nearestAddress = forwardedFor.split(',').at(-1)?.trim();
  return nearestAddress ? normalizedIp(nearestAddress) ?? 'unknown' : 'unknown';
}

function pruneExpired(now: number) {
  for (const [key, bucket] of buckets) {
    if (now >= bucket.startedAt + bucket.windowMs) buckets.delete(key);
  }
  lastPrunedAt = now;
}

export function consumeRateLimit(scope: RateLimitScope, identity: string, limit: number, windowMs: number, now = Date.now()): RateLimitResult {
  if (now - lastPrunedAt >= 30_000) pruneExpired(now);
  let key = `${scope}:client:${identity}`;
  let bucket = buckets.get(key);
  if (!bucket && buckets.size >= MAX_CLIENT_BUCKETS) {
    key = `${scope}:capacity-overflow`;
    bucket = buckets.get(key);
  }
  if (!bucket) {
    bucket = { startedAt: now, count: 0, windowMs };
  } else if (now >= bucket.startedAt + bucket.windowMs) {
    bucket = { startedAt: now, count: 0, windowMs };
  }
  if (bucket.count >= limit) {
    buckets.delete(key);
    buckets.set(key, bucket);
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((bucket.startedAt + bucket.windowMs - now) / 1000)) };
  }
  bucket.count += 1;
  buckets.delete(key);
  buckets.set(key, bucket);
  return { allowed: true };
}

export function checkRequestRateLimit(request: NextRequest, scope: RateLimitScope, limit: number, windowMs: number, now = Date.now()) {
  return consumeRateLimit(scope, getClientIp(request), limit, windowMs, now);
}

export function rateLimitResponse(result: RateLimitResult) {
  if (result.allowed) return null;
  return NextResponse.json({ error: 'Muitas solicitações. Tente novamente mais tarde.' }, {
    status: 429,
    headers: { 'Retry-After': String(result.retryAfterSeconds) },
  });
}

export function getRateLimitBucketCount() {
  return buckets.size;
}
