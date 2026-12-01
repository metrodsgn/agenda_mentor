import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { createHash } from 'node:crypto';
import { COOKIE, issueAdminSession } from '@/lib/admin-auth';
import { BOOKING_TEST_COOKIE, issueBookingTestAuthorization } from '@/lib/booking-test';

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

function createDatabase(options: { existing?: Record<string, unknown>; expiredDuringInsert?: boolean } = {}) {
  const insert = vi.fn(() => ({ select: () => ({ single: async () => ({ data: { id: 'booking-test-id' }, error: null }) }) }));
  const update = vi.fn().mockImplementation((payload: Record<string, unknown>) => {
    const pending = {
      eq() { return this; },
      select() { return this; },
      maybeSingle: async () => ({ data: options.expiredDuringInsert ? null : { id: 'booking-test-id' }, error: null }),
    };
    if (payload.status === 'confirmed' || payload.email_sent === true) return pending;
    return pending;
  });
  const db = {
    rpc: vi.fn().mockImplementation(async () => {
      if (options.existing?.status === 'pending' && Date.now() - new Date(String(options.existing.created_at)).getTime() >= 15 * 60_000) options.existing.status = 'cancelled';
      return { data: [], error: null };
    }),
    from(table: string) {
      if (table === 'mentor_settings') return { select: () => ({ limit: () => ({ single: async () => ({ data: { availability: { '1': ['09:00-17:00'], '2': ['09:00-17:00'], '3': ['09:00-17:00'], '4': ['09:00-17:00'], '5': ['09:00-17:00'] }, availability_overrides: {}, blocked_dates: [], session_buffer_minutes: 0 }, error: null }) }) }) };
      return {
        select(columns: string) {
          const chain = {
            eq() { return this; },
            in() { return this; },
            lt() { return this; },
            gt() { return this; },
            limit: async () => ({ data: [], error: null }),
            maybeSingle: async () => {
              if (columns.includes('request_fingerprint')) return { data: options.existing ?? null, error: null };
              return { data: options.expiredDuringInsert ? { status: 'cancelled' } : options.existing ?? null, error: null };
            },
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
    vi.stubEnv('BOOKING_TEST_EMAIL', '');
    vi.stubEnv('MENTOR_EMAIL', '');
    vi.stubEnv('RESEND_FROM', 'noreply@example.test');
    vi.stubEnv('RESEND_API_KEY', 'test-key');
    vi.stubEnv('GOOGLE_CALENDAR_ID', 'primary');
    mocks.getCalendarClient.mockReset();
    mocks.getSupabase.mockReset();
    mocks.sendEmail.mockReset();
    vi.stubEnv('TURNSTILE_SECRET_KEY', '');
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

  it('uses Supabase, Calendar, Meet and Resend for an explicitly authorized test booking', async () => {
    vi.stubEnv('BOOKING_TEST_EMAIL', ` ${input.email.toUpperCase()} `);
    vi.stubEnv('ADMIN_SESSION_SECRET', 'a-test-session-secret-at-least-32-characters');
    vi.stubEnv('APP_URL', 'https://agenda.test');
    const adminCookie = `${COOKIE}=${issueAdminSession()}`;
    const grant = issueBookingTestAuthorization(new NextRequest('https://agenda.test', { headers: { cookie: adminCookie } }));
    const { db, insert, update } = createDatabase();
    mocks.getSupabase.mockReturnValue(db);
    const insertEvent = vi.fn().mockResolvedValue({ data: { id: input.idempotencyKey.replaceAll('-', ''), hangoutLink: 'https://meet.example.test/room' } });
    mocks.getCalendarClient.mockResolvedValue({
      freebusy: { query: vi.fn().mockResolvedValue({ data: { calendars: { primary: { busy: [] } } } }) },
      events: { get: vi.fn().mockRejectedValue({ code: 404 }), insert: insertEvent },
    });
    mocks.sendEmail.mockResolvedValue({ error: null });
    const response = await POST(new NextRequest('http://127.0.0.1:3100/api/bookings', {
      method: 'POST', headers: { origin: 'https://agenda.test', cookie: `${adminCookie}; ${BOOKING_TEST_COOKIE}=${grant}`, 'x-forwarded-for': '198.51.100.149', 'content-type': 'application/json' },
      body: JSON.stringify({ ...input, date: validFutureDate() }),
    }));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ emailSent: true, meetUrl: 'https://meet.example.test/room' });
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ email: input.email, status: 'pending' }));
    expect(insertEvent).toHaveBeenCalledWith(expect.objectContaining({ conferenceDataVersion: 1, requestBody: expect.objectContaining({ conferenceData: expect.any(Object) }) }), expect.any(Object));
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ status: 'confirmed' }));
    expect(mocks.sendEmail).toHaveBeenCalledOnce();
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

  it('allows only one Calendar insert when concurrent requests race for the same slot', async () => {
    const { db } = createDatabase();
    let slotTaken = false;
    let insertedRows = 0;
    mocks.getSupabase.mockReturnValue({
      ...db,
      from(table: string) {
        const builder = db.from(table);
        if (table !== 'bookings') return builder;
        return {
          ...builder,
          insert: () => ({ select: () => ({ single: async () => {
            // Simulate PostgreSQL's atomic exclusion check at insertion time.
            if (slotTaken) return { data: null, error: { code: '23P01' } };
            slotTaken = true;
            insertedRows += 1;
            return { data: { id: 'winner-id' }, error: null };
          } }) }),
        };
      },
    });
    let checks = 0;
    let release!: () => void;
    const barrier = new Promise<void>(resolve => { release = resolve; });
    const insertEvent = vi.fn().mockResolvedValue({ data: { id: 'winner-event' } });
    mocks.getCalendarClient.mockResolvedValue({
      freebusy: { query: vi.fn(async () => {
        checks += 1;
        if (checks === 2) release();
        await barrier;
        return { data: { calendars: { primary: { busy: [] } } } };
      }) },
      events: { get: vi.fn().mockRejectedValue({ code: 404 }), insert: insertEvent, delete: vi.fn() },
    });
    vi.stubEnv('RESEND_API_KEY', '');
    const requests = ['123e4567-e89b-42d3-a456-426614174001', '123e4567-e89b-42d3-a456-426614174002'].map((idempotencyKey, index) =>
      POST(new NextRequest('https://agenda.test/api/bookings', { method: 'POST', headers: { 'x-forwarded-for': `198.51.100.${110 + index}`, 'content-type': 'application/json' }, body: JSON.stringify({ ...input, idempotencyKey, date: validFutureDate() }) })),
    );
    const responses = await Promise.all(requests);
    expect(responses.map(response => response.status).sort()).toEqual([201, 409]);
    expect(insertedRows).toBe(1);
    expect(insertEvent).toHaveBeenCalledOnce();
  });

  it('removes a late Calendar event when expiration wins the race with confirmation', async () => {
    const { db, update } = createDatabase({ expiredDuringInsert: true });
    mocks.getSupabase.mockReturnValue(db);
    const removeEvent = vi.fn().mockResolvedValue({});
    mocks.getCalendarClient.mockResolvedValue({
      freebusy: { query: vi.fn().mockResolvedValue({ data: { calendars: { primary: { busy: [] } } } }) },
      events: {
        get: vi.fn().mockRejectedValue({ code: 404 }),
        insert: vi.fn().mockResolvedValue({ data: { id: input.idempotencyKey.replaceAll('-', '') } }),
        delete: removeEvent,
      },
    });
    const response = await POST(new NextRequest('https://agenda.test/api/bookings', { method: 'POST', headers: { 'x-forwarded-for': '198.51.100.113', 'content-type': 'application/json' }, body: JSON.stringify({ ...input, date: validFutureDate() }) }));
    expect(response.status).toBe(409);
    expect(update).toHaveBeenCalledWith({ status: 'cancelled', pending_cleanup_required: true });
    expect(removeEvent).toHaveBeenCalledWith(expect.objectContaining({ eventId: input.idempotencyKey.replaceAll('-', '') }), expect.any(Object));
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it.each([
    { ageMinutes: 1, expectedStatus: 202, recovers: false },
    { ageMinutes: 16, expectedStatus: 409, recovers: true },
  ])('handles a pending key aged $ageMinutes minutes without creating another event', async ({ ageMinutes, expectedStatus, recovers }) => {
    const date = validFutureDate();
    const fingerprint = createHash('sha256').update(JSON.stringify({ date, time: input.time, format: input.format, priority1: input.priority1, priority2: input.priority2, challenge: '', fullName: input.fullName, startup: input.startup, email: input.email, whatsapp: input.whatsapp })).digest('hex');
    const { db, insert } = createDatabase({ existing: { id: 'pending-id', status: 'pending', request_fingerprint: fingerprint, created_at: new Date(Date.now() - ageMinutes * 60_000).toISOString() } });
    mocks.getSupabase.mockReturnValue(db);
    const createEvent = vi.fn();
    mocks.getCalendarClient.mockResolvedValue({ events: { insert: createEvent } });
    const response = await POST(new NextRequest('https://agenda.test/api/bookings', { method: 'POST', headers: { 'x-forwarded-for': `198.51.100.${120 + ageMinutes}`, 'content-type': 'application/json' }, body: JSON.stringify({ ...input, date }) }));
    expect(response.status).toBe(expectedStatus);
    expect(db.rpc).toHaveBeenCalledTimes(recovers ? 1 : 0);
    expect(insert).not.toHaveBeenCalled();
    expect(createEvent).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('replays success when confirmation wins the race against expiration', async () => {
    const date = validFutureDate();
    const fingerprint = createHash('sha256').update(JSON.stringify({ date, time: input.time, format: input.format, priority1: input.priority1, priority2: input.priority2, challenge: '', fullName: input.fullName, startup: input.startup, email: input.email, whatsapp: input.whatsapp })).digest('hex');
    const existing = { id: 'confirmed-winner', status: 'pending', request_fingerprint: fingerprint, created_at: new Date(Date.now() - 16 * 60_000).toISOString(), email_sent: true };
    const { db, insert } = createDatabase({ existing });
    db.rpc.mockImplementation(async () => {
      existing.status = 'confirmed';
      return { data: [], error: null };
    });
    mocks.getSupabase.mockReturnValue(db);
    const removeEvent = vi.fn();
    mocks.getCalendarClient.mockResolvedValue({ events: { delete: removeEvent } });
    const response = await POST(new NextRequest('https://agenda.test/api/bookings', { method: 'POST', headers: { 'x-forwarded-for': '198.51.100.140', 'content-type': 'application/json' }, body: JSON.stringify({ ...input, date }) }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ id: 'confirmed-winner', emailSent: true });
    expect(insert).not.toHaveBeenCalled();
    expect(removeEvent).not.toHaveBeenCalled();
  });
});
