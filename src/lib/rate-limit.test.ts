import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { consumeRateLimit, getClientIp, getRateLimitBucketCount, rateLimitResponse, RATE_LIMIT_MAX_BUCKETS } from './rate-limit';

describe('rate limiting', () => {
  it('uses only the proxy-appended rightmost IP and rejects malformed values', () => {
    const trusted = new NextRequest('https://agenda.example/api', { headers: { 'x-forwarded-for': '203.0.113.44, 198.51.100.17' } });
    const malformed = new NextRequest('https://agenda.example/api', { headers: { 'x-forwarded-for': '198.51.100.17, not-an-ip' } });
    const absent = new NextRequest('https://agenda.example/api');
    expect(getClientIp(trusted)).toBe('198.51.100.17');
    expect(getClientIp(malformed)).toBe('unknown');
    expect(getClientIp(absent)).toBe('unknown');
  });

  it('allows five attempts then returns the remaining fixed-window retry time', () => {
    const start = 1_800_000_000_000;
    for (let i = 0; i < 5; i += 1) expect(consumeRateLimit('admin-login', 'test-login-window', 5, 15 * 60_000, start + i)).toEqual({ allowed: true });
    const denied = consumeRateLimit('admin-login', 'test-login-window', 5, 15 * 60_000, start + 1_000);
    expect(denied).toEqual({ allowed: false, retryAfterSeconds: 899 });
    const response = rateLimitResponse(denied);
    expect(response?.status).toBe(429);
    expect(response?.headers.get('retry-after')).toBe('899');
  });

  it('expires buckets and bounds memory for arbitrary identities', () => {
    const start = 1_800_100_000_000;
    consumeRateLimit('availability', 'expiry-test', 30, 10 * 60_000, start);
    expect(consumeRateLimit('availability', 'expiry-test', 30, 10 * 60_000, start + 10 * 60_000)).toEqual({ allowed: true });
    for (let i = 0; i < RATE_LIMIT_MAX_BUCKETS + 500; i += 1) consumeRateLimit('booking', `capacity-test-${i}`, 5, 10 * 60_000, start + i);
    expect(getRateLimitBucketCount()).toBeLessThanOrEqual(RATE_LIMIT_MAX_BUCKETS);
  });
});
