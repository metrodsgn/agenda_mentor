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
  idempotencyKey: '123e4567-e89b-42d3-a456-426614174000', date: '', time: '09:00', format: 'online',
  priority1: 'valor', priority2: 'branding', challenge: '', fullName: 'Pessoa Teste', startup: 'Startup Teste',
  email: 'pessoa@example.test', whatsapp: '+55 85 99999-9999', privacy: true,
};
function validFutureDate() {
  const date = new Date(); date.setUTCDate(date.getUTCDate() + 30);
  while (date.getUTCDay() === 0 || date.getUTCDay() === 6) date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}
function createDatabase(existing: Record<string, unknown> | null = null) {
  const inserted: Record<string, unknown>[] = [];
  const updates: Record<string, unknown>[] = [];
  const insert = vi.fn((payload: Record<string, unknown>) => ({ select: () => ({ single: async () => { inserted.push(payload); return { data: { id: 'booking-test-id' }, error: null }; } }) }));
  const db = {
    rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
    from(table: string) {
      if (table === 'mentor_settings') return { select: (columns: string) => ({ limit: () => ({ single: async () => ({ data: columns === 'notification_email' ? { notification_email: 'mentor@example.test' } : { availability: { '1':['09:00-17:00'],'2':['09:00-17:00'],'3':['09:00-17:00'],'4':['09:00-17:00'],'5':['09:00-17:00'] }, availability_overrides: {}, blocked_dates: [], session_buffer_minutes: 0 }, error: null }) }) }) };
      return {
        select(columns: string) {
          const chain = { eq() { return this; }, in() { return this; }, lt() { return this; }, gt() { return this; },
            limit: async () => ({ data: [], error: null }),
            maybeSingle: async () => columns.includes('request_fingerprint') ? { data: existing, error: null } : { data: existing, error: null },
          };
          return chain;
        }, insert, update(payload: Record<string, unknown>) { updates.push(payload); return { eq() { return this; }, then(resolve: (value: unknown) => unknown) { return Promise.resolve({ data: null, error: null }).then(resolve); } }; },
      };
    },
  };
  return { db, inserted, updates, insert };
}
function request(body: Record<string, unknown>, ip = '198.51.100.81', authenticated = false) {
  const adminCookie = authenticated ? `${COOKIE}=${issueAdminSession()}` : '';
  const grant = authenticated ? issueBookingTestAuthorization(new NextRequest('https://agenda.test', { headers: { cookie: adminCookie } })) : '';
  return new NextRequest('https://agenda.test/api/bookings', {
    method: 'POST', headers: { origin: 'https://agenda.test', cookie: authenticated ? `${adminCookie}; ${BOOKING_TEST_COOKIE}=${grant}` : '', 'x-forwarded-for': ip, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}
const calendar = (freebusy: unknown = { data: { calendars: { primary: { busy: [] } } } }) => ({ freebusy: { query: vi.fn().mockResolvedValue(freebusy) }, events: { get: vi.fn(), insert: vi.fn(), delete: vi.fn() } });

describe('booking request consistency protections', () => {
  beforeEach(() => {
    vi.stubEnv('BOOKING_MODE', 'production'); vi.stubEnv('BOOKING_TEST_EMAIL', ''); vi.stubEnv('MENTOR_EMAIL', 'mentor@example.test');
    vi.stubEnv('RESEND_FROM', 'noreply@example.test'); vi.stubEnv('RESEND_API_KEY', 'test-key'); vi.stubEnv('GOOGLE_CALENDAR_ID', 'primary');
    vi.stubEnv('TURNSTILE_SECRET_KEY', '');
    mocks.getSupabase.mockReset(); mocks.getCalendarClient.mockReset(); mocks.sendEmail.mockReset().mockResolvedValue({ error: null });
  });

  it('fails closed when Google FreeBusy errors and creates no request', async () => {
    const store = createDatabase(); mocks.getSupabase.mockReturnValue(store.db);
    mocks.getCalendarClient.mockResolvedValue({ freebusy: { query: vi.fn().mockRejectedValue(new Error('private provider details')) } });
    const response = await POST(request({ ...input, date: validFutureDate() }));
    expect(response.status).toBe(503); expect(store.insert).not.toHaveBeenCalled();
  });

  it('stores a pending approval request, not a confirmed booking, before creating any Calendar event', async () => {
    const store = createDatabase(); mocks.getSupabase.mockReturnValue(store.db);
    const google = calendar(); mocks.getCalendarClient.mockResolvedValue(google);
    const response = await POST(request({ ...input, date: validFutureDate() }));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ approvalStatus: 'awaiting_approval', emailAccepted: true });
    expect(store.inserted[0]).toMatchObject({ status: 'pending', approval_status: 'awaiting_approval', provisioning_status: 'not_started', whatsapp: '+5585999999999' });
    expect(google.events.insert).not.toHaveBeenCalled(); expect(google.events.get).not.toHaveBeenCalled();
    expect(mocks.sendEmail).toHaveBeenCalledTimes(2);
  });

  it('replays an approved matching idempotency key without sending another request or creating an event', async () => {
    const date = validFutureDate();
    const parsedInput = { ...input, date, email: input.email.toLowerCase(), fullName: input.fullName, startup: input.startup, whatsapp: '+5585999999999' };
    const fingerprint = createHash('sha256').update(JSON.stringify(parsedInput)).digest('hex');
    const store = createDatabase({ id: 'existing-id', idempotency_key: input.idempotencyKey, status: 'confirmed', approval_status: 'approved', meet_url: 'https://meet.google.com/abc-defg-hij', request_fingerprint: fingerprint, created_at: new Date().toISOString() });
    mocks.getSupabase.mockReturnValue(store.db); mocks.getCalendarClient.mockResolvedValue({});
    const response = await POST(request({ ...input, date }, '198.51.100.82'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ id: 'existing-id', approvalStatus: 'approved', meetUrl: 'https://meet.google.com/abc-defg-hij' });
    expect(store.insert).not.toHaveBeenCalled(); expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('requires the authorized test email, admin session and session-bound grant while production is enabled', async () => {
    vi.stubEnv('BOOKING_TEST_EMAIL', 'pessoa@example.test');
    vi.stubEnv('ADMIN_SESSION_SECRET', 'a-test-session-secret-at-least-32-characters');
    vi.stubEnv('APP_URL', 'https://agenda.test');
    expect((await POST(request({ ...input, date: validFutureDate() }, '198.51.100.83'))).status).toBe(403);
    const store = createDatabase(); mocks.getSupabase.mockReturnValue(store.db);
    const google = calendar(); mocks.getCalendarClient.mockResolvedValue(google);
    expect((await POST(request({ ...input, date: validFutureDate() }, '198.51.100.84', true))).status).toBe(201);
    expect(google.events.insert).not.toHaveBeenCalled();
  });
});
