import { isIP } from 'node:net';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

export type RateLimitScope = 'admin-login' | 'admin-bookings' | 'booking' | 'availability';
type Bucket = { startedAt: number; count: number; windowMs: number };
export type RateLimitResult = { allowed: true } | { allowed: false; retryAfterSeconds: number };

export const RATE_LIMIT_MAX_BUCKETS = 10_000;
export const AVAILABILITY_RATE_LIMIT = 120;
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
  // Select the client address immediately before the configured trusted proxy suffix.
  // CloudPanel directly in front of Next.js uses one hop; Cloudflare + CloudPanel uses two.
  const forwardedFor = request.headers.get('x-forwarded-for');
  if (!forwardedFor || forwardedFor.length > 512) return 'unknown';
  const chain = forwardedFor.split(',').map(value => value.trim());
  const configuredHops = Number(process.env.RATE_LIMIT_TRUSTED_PROXY_HOPS || '1');
  const trustedHops = Number.isInteger(configuredHops) && configuredHops >= 1 && configuredHops <= 5 ? configuredHops : 1;
  const clientAddress = chain[chain.length - trustedHops];
  return clientAddress ? normalizedIp(clientAddress) ?? 'unknown' : 'unknown';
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
