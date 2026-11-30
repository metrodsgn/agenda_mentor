import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { createHash } from 'node:crypto';

const mocks = vi.hoisted(() => ({ getCalendarClient: vi.fn(), getSupabase: vi.fn(), sendEmail: vi.fn() }));
vi.mock('@/lib/integrations', () => ({ getCalendarClient: mocks.getCalendarClient, getSupabase: mocks.getSupabase }));
vi.mock('resend', () => ({ Resend: class { emails = { send: mocks.sendEmail }; } }));

import { POST } from './route';

const input = {
  idempotencyKey: '123e4567-e89b-42d3-a456-426614174000',
  date: '', time: '09:00', format: 'online', priority1: 'valor', priority2: 'branding',
  fullName: 'Pessoa Teste', startup: 'Startup Teste', email: 'pessoa@example.test', whatsapp: '+55 85999999999', privacy: true,
};

function validFutureDate() {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + 30);
  while (date.getUTCDay() === 0 || date.getUTCDay() === 6) date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

function createDatabase(options: { existing?: Record<string, unknown> } = {}) {
  const insert = vi.fn(() => ({ select: () => ({ single: async () => ({ data: { id: 'booking-test-id' }, error: null }) }) }));
  const update = vi.fn().mockImplementation((payload: Record<string, unknown>) => {
    const pending = {
      eq() { return this; },
      select() { return this; },
      maybeSingle: async () => ({ data: { id: 'booking-test-id' }, error: null }),
    };
    if (payload.status === 'confirmed' || payload.email_sent === true) return pending;
    return pending;
  });
  const db = {
    from(table: string) {
      if (table === 'mentor_settings') return { select: () => ({ limit: () => ({ single: async () => ({ data: { availability: { '1': ['09:00-17:00'], '2': ['09:00-17:00'], '3': ['09:00-17:00'], '4': ['09:00-17:00'], '5': ['09:00-17:00'] }, availability_overrides: {}, blocked_dates: [], session_buffer_minutes: 0 }, error: null }) }) }) };
      return {
        select(columns: string) {
          const chain = {
            eq() { return this; },
            lt() { return this; },
            gt() { return this; },
            limit: async () => ({ data: [], error: null }),
            maybeSingle: async () => columns.includes('request_fingerprint') && options.existing ? { data: options.existing, error: null } : { data: null, error: null },
          };
          return chain;
        },
        insert,
        update,
        delete: vi.fn(),
      };
    },
  };
  return { db, insert, update };
}

describe('booking consistency protections', () => {
  beforeEach(() => {
    vi.stubEnv('BOOKING_MODE', 'production');
    vi.stubEnv('RESEND_FROM', 'noreply@example.test');
    vi.stubEnv('RESEND_API_KEY', 'test-key');
    vi.stubEnv('GOOGLE_CALENDAR_ID', 'primary');
    mocks.getCalendarClient.mockReset();
    mocks.getSupabase.mockReset();
    mocks.sendEmail.mockReset();
  });

  it('fails closed when Google FreeBusy errors and creates no booking', async () => {
    const { db, insert } = createDatabase();
    mocks.getSupabase.mockReturnValue(db);
    mocks.getCalendarClient.mockResolvedValue({ freebusy: { query: vi.fn().mockRejectedValue(new Error('private provider details')) } });
    const response = await POST(new NextRequest('https://agenda.test/api/bookings', { method: 'POST', headers: { 'x-forwarded-for': '198.51.100.81', 'content-type': 'application/json' }, body: JSON.stringify({ ...input, date: validFutureDate() }) }));
    expect(response.status).toBe(503);
    expect(insert).not.toHaveBeenCalled();
  });

  it('keeps a confirmed reservation when email delivery throws', async () => {
    const { db, insert, update } = createDatabase();
    mocks.getSupabase.mockReturnValue(db);
    const calendar = {
      freebusy: { query: vi.fn().mockResolvedValue({ data: { calendars: { primary: { busy: [] } } } }) },
      events: {
        get: vi.fn().mockRejectedValue(Object.assign(new Error('not found'), { code: 404 })),
        insert: vi.fn().mockResolvedValue({ data: { id: input.idempotencyKey.replaceAll('-', ''), hangoutLink: 'https://meet.example.test/room' } }),
        delete: vi.fn(),
      },
    };
    mocks.getCalendarClient.mockResolvedValue(calendar);
    mocks.sendEmail.mockRejectedValue(new Error('private mail provider details'));
    const response = await POST(new NextRequest('https://agenda.test/api/bookings', { method: 'POST', headers: { 'x-forwarded-for': '198.51.100.82', 'content-type': 'application/json' }, body: JSON.stringify({ ...input, date: validFutureDate() }) }));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ id: 'booking-test-id', emailSent: false });
    expect(insert).toHaveBeenCalledOnce();
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ status: 'confirmed' }));
  });

  it('replays a confirmed matching idempotency key without creating a second booking', async () => {
    const date = validFutureDate();
    const fingerprint = createHash('sha256').update(JSON.stringify({ date, time: input.time, format: input.format, priority1: input.priority1, priority2: input.priority2, challenge: '', fullName: input.fullName, startup: input.startup, email: input.email, whatsapp: input.whatsapp })).digest('hex');
    const { db, insert } = createDatabase({ existing: { id: 'existing-id', status: 'confirmed', meet_url: null, email_sent: true, request_fingerprint: fingerprint, created_at: new Date().toISOString() } });
    mocks.getSupabase.mockReturnValue(db);
    mocks.getCalendarClient.mockResolvedValue({});
    const response = await POST(new NextRequest('https://agenda.test/api/bookings', { method: 'POST', headers: { 'x-forwarded-for': '198.51.100.83', 'content-type': 'application/json' }, body: JSON.stringify({ ...input, date }) }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ id: 'existing-id', emailSent: true });
    expect(insert).not.toHaveBeenCalled();
  });
});
