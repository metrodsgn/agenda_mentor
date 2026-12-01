// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const send = vi.hoisted(() => vi.fn());
vi.mock('resend', () => ({ Resend: class { emails = { send }; } }));
import { buildBookingEmail, safeMeetUrl, sendBookingEmail } from './booking-email';

const base = {
  bookingId: 'booking-id', operationId: 'operation-id', fullName: 'Pessoa & Equipe', startup: 'Startup Teste',
  email: 'person@example.test', format: 'online' as const,
  startsAt: '2027-02-01T14:00:00Z', endsAt: '2027-02-01T15:00:00Z', meetUrl: 'https://meet.google.com/abc-defg-hij',
};

describe('Metro Design transactional email templates', () => {
  it('renders old and new dates in Portuguese and Fortaleza time with a current Meet link', () => {
    const { html, text } = buildBookingEmail({ ...base, kind: 'rescheduled', previousStartsAt: '2027-01-31T12:00:00Z', previousEndsAt: '2027-01-31T13:00:00Z' });
    expect(text).toContain('31 de janeiro de 2027, das 09:00 às 10:00');
    expect(text).toContain('01 de fevereiro de 2027, das 11:00 às 12:00');
    expect(text).toContain('America/Fortaleza');
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.documentElement.lang).toBe('pt-BR');
    expect(doc.querySelector('meta[name="viewport"]')).not.toBeNull();
    expect(doc.querySelector('style')?.textContent).toContain('max-width:600px');
    expect(doc.querySelector('a')?.href).toBe(base.meetUrl);
    expect(doc.querySelector('h1')?.textContent).toContain('reagendada');
    expect(doc.body.textContent).toContain('Pessoa & Equipe');
  });

  it('escapes personal data and rejects unsafe links', () => {
    const { html } = buildBookingEmail({ ...base, kind: 'confirmed', fullName: '<script>alert(1)</script>', startup: '<img src=x onerror=alert(1)>', meetUrl: 'javascript:alert(1)' });
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.querySelectorAll('script,img,a')).toHaveLength(0);
    expect(doc.body.textContent).toContain('<script>alert(1)</script>');
    expect(safeMeetUrl('https://meet.google.com.attacker.test/room')).toBeNull();
    expect(safeMeetUrl('https://user:password@meet.google.com/room')).toBeNull();
    expect(safeMeetUrl('http://meet.google.com/room')).toBeNull();
  });

  it('does not offer a Meet link for cancelled or in-person meetings', () => {
    const cancelled = buildBookingEmail({ ...base, kind: 'cancelled' });
    expect(cancelled.text).toContain('cancelada');
    expect(cancelled.html).not.toContain('href=');
    expect(buildBookingEmail({ ...base, kind: 'confirmed', format: 'presencial' }).html).not.toContain('href=');
  });

  it('handles the previous calendar day in Fortaleza instead of displaying the UTC date', () => {
    const { text } = buildBookingEmail({ ...base, kind: 'confirmed', startsAt: '2027-02-02T01:00:00Z', endsAt: '2027-02-02T02:00:00Z' });
    expect(text).toContain('01 de fevereiro de 2027, das 22:00 às 23:00');
  });
});

describe('Resend delivery boundaries', () => {
  beforeEach(() => {
    vi.stubEnv('BOOKING_MODE', 'production');
    vi.stubEnv('RESEND_FROM', 'mentoria@example.test');
    vi.stubEnv('RESEND_API_KEY', 'test-key');
    vi.stubEnv('MENTOR_EMAIL', 'mentor@example.test');
    send.mockReset().mockResolvedValue({ error: null });
  });
  afterEach(() => vi.unstubAllEnvs());

  it('sends private messages to both recipients with stable, distinct idempotency keys', async () => {
    expect(await sendBookingEmail({ ...base, kind: 'confirmed' })).toEqual({ participant: true, mentor: true });
    expect(send.mock.calls.map(([mail]) => mail.to)).toEqual([['person@example.test'], ['mentor@example.test']]);
    const keys = send.mock.calls.map(([, options]) => options.idempotencyKey);
    expect(new Set(keys).size).toBe(2);
    expect(keys.every(key => !key.includes('@'))).toBe(true);
    await sendBookingEmail({ ...base, kind: 'confirmed' });
    expect(send.mock.calls.slice(2).map(([, options]) => options.idempotencyKey)).toEqual(keys);
    await sendBookingEmail({ ...base, kind: 'confirmed', operationId: 'new-operation' });
    expect(send.mock.calls[4][1].idempotencyKey).not.toBe(keys[0]);
  });

  it('sends only once if mentor and participant are the same address', async () => {
    vi.stubEnv('MENTOR_EMAIL', ` ${base.email.toUpperCase()} `);
    expect(await sendBookingEmail({ ...base, kind: 'cancelled' })).toEqual({ participant: true, mentor: true });
    expect(send).toHaveBeenCalledOnce();
  });

  it('attempts the mentor even when the participant delivery throws', async () => {
    send.mockRejectedValueOnce(new Error('provider details')).mockResolvedValueOnce({ error: null });
    expect(await sendBookingEmail({ ...base, kind: 'cancelled' })).toEqual({ participant: false, mentor: true });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('handles API errors and missing configuration without throwing', async () => {
    send.mockResolvedValue({ error: { message: 'private provider details' } });
    expect(await sendBookingEmail({ ...base, kind: 'cancelled' })).toEqual({ participant: false, mentor: false });
    send.mockClear();
    vi.stubEnv('RESEND_API_KEY', '');
    expect(await sendBookingEmail({ ...base, kind: 'cancelled' })).toEqual({ participant: false, mentor: false });
    expect(send).not.toHaveBeenCalled();
  });

  it('does not send anything in demo mode', async () => {
    vi.stubEnv('BOOKING_MODE', 'demo');
    expect(await sendBookingEmail({ ...base, kind: 'confirmed' })).toEqual({ participant: false, mentor: false });
    expect(send).not.toHaveBeenCalled();
  });
});
