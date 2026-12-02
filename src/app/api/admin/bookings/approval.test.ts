import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { COOKIE, issueAdminSession } from '@/lib/admin-auth';

const mocks = vi.hoisted(() => ({ getSupabase: vi.fn(), getCalendarClient: vi.fn(), send: vi.fn() }));
vi.mock('@/lib/integrations', () => ({ getSupabase: mocks.getSupabase, getCalendarClient: mocks.getCalendarClient }));
vi.mock('resend', () => ({ Resend: class { emails = { send: mocks.send }; } }));
import { POST as decideBooking } from './route';
import { POST as requestBooking } from '@/app/api/bookings/route';

const bookingId = '123e4567-e89b-42d3-a456-426614174000';
const idempotencyKey = '123e4567-e89b-42d3-a456-426614174001';
const startAt = '2027-12-01T12:00:00.000Z';
const endAt = '2027-12-01T13:00:00.000Z';
const baseBooking = {
  id: bookingId, idempotency_key: idempotencyKey, start_at: startAt, end_at: endAt, created_at: '2027-01-01T00:00:00.000Z',
  status: 'pending', approval_status: 'awaiting_approval', provisioning_status: 'not_started', approval_expires_at: '2027-12-01T12:00:00.000Z',
  full_name: 'Pessoa Teste', startup_name: 'Startup Teste', email: 'person@example.test', whatsapp: '+5585999999999',
  format: 'online', priority_1: 'valor', priority_2: 'branding', challenge: 'Validar proposta de valor', meet_url: null,
  decision_note: null, request_email_accepted: false, decision_email_accepted: false, expiration_email_accepted: false,
};

type Row = Record<string, unknown>;
function createStore(options: { conflict?: boolean; calendarConflict?: boolean; insertFailure?: boolean; initial?: Row } = {}) {
  let state: Row | null = options.initial ? { ...options.initial } : null;
  const writes: Row[] = [];
  const rpc = vi.fn(async (name: string, args: Record<string, unknown> = {}) => {
    if (name === 'complete_past_bookings') return { data: 0, error: null };
    if (name === 'claim_expired_booking_requests' || name === 'claim_abandoned_booking_cleanup') return { data: [], error: null };
    if (name === 'claim_booking_approval') {
      if (!state || state.approval_status !== 'awaiting_approval' || state.status !== 'pending' || state.provisioning_status === 'processing') return { data: [], error: null };
      Object.assign(state, { provisioning_status: 'processing', approval_operation_id: args.p_operation_id, approval_locked_until: '2027-12-01T10:02:00.000Z' });
      return { data: [{ ...state }], error: null };
    }
    if (name === 'finish_booking_approval') {
      if (!state || state.approval_operation_id !== args.p_operation_id) return { data: false, error: null };
      Object.assign(state, { status: 'confirmed', approval_status: 'approved', provisioning_status: 'complete', google_event_id: args.p_google_event_id, meet_url: args.p_meet_url, decision_at: new Date().toISOString() });
      return { data: true, error: null };
    }
    if (name === 'release_booking_approval') {
      if (state && state.approval_operation_id === args.p_operation_id && state.approval_status === 'awaiting_approval') Object.assign(state, { provisioning_status: args.p_failed ? 'failed' : 'not_started', approval_operation_id: null, approval_locked_until: null });
      return { data: true, error: null };
    }
    if (name === 'decide_booking_request') {
      if (!state || state.approval_status !== 'awaiting_approval' || state.provisioning_status === 'processing') return { data: [], error: null };
      Object.assign(state, { status: 'cancelled', approval_status: 'rejected', provisioning_status: 'complete', decision_note: args.p_note, decision_at: new Date().toISOString() });
      return { data: [{ ...state }], error: null };
    }
    return { data: [], error: null };
  });
  const from = vi.fn((table: string) => {
    let selected = '';
    let payload: Row | null = null;
    const filters: Array<[string, unknown]> = [];
    let excludedId: string | null = null;
    const query = {
      select(columns = '') { selected = columns; return this; },
      eq(column: string, value: unknown) { filters.push([column, value]); return this; },
      neq(column: string, value: unknown) { if (column === 'id') excludedId = String(value); return this; },
      in() { return this; }, lt() { return this; }, gt() { return this; }, order() { return this; },
      limit() { return this; },
      maybeSingle: async () => {
        if (table === 'mentor_settings') return { data: selected === 'notification_email' ? { notification_email: 'mentor@example.test' } : { availability: { '3': ['09:00-17:00'] }, availability_overrides: {}, blocked_dates: [], session_buffer_minutes: 0 }, error: null };
        if (excludedId) return { data: options.conflict ? { id: 'other-booking' } : null, error: null };
        const matches = state && filters.every(([key, value]) => state?.[key] === value);
        return { data: matches ? { ...state } : null, error: null };
      },
      single: async () => {
        if (table === 'mentor_settings') return { data: selected === 'notification_email' ? { notification_email: 'mentor@example.test' } : { availability: { '3': ['09:00-17:00'] }, availability_overrides: {}, blocked_dates: [], session_buffer_minutes: 0 }, error: null };
        return { data: state ? { ...state } : null, error: state ? null : { code: 'not_found' } };
      },
      insert(value: Row) { payload = value; return this; },
      update(value: Row) { payload = value; return this; },
      then(resolve: (value: unknown) => unknown) { if (payload && table === 'bookings' && state) { Object.assign(state, payload); writes.push(payload); } const result = table === 'bookings' && excludedId ? { data: options.conflict ? [{ id: 'other-booking' }] : [], error: null } : { data: [], error: null }; return Promise.resolve(result).then(resolve); },
    };
    const originalSingle = query.single;
    query.single = async () => {
      if (table === 'bookings' && payload && 'idempotency_key' in payload) {
        if (options.insertFailure) return { data: null, error: { code: '23505' } };
        state = { ...payload, id: bookingId, created_at: new Date().toISOString(), approval_status: 'awaiting_approval', provisioning_status: 'not_started', request_email_accepted: false };
        writes.push(payload);
        return { data: { id: bookingId }, error: null };
      }
      return originalSingle();
    };
    return query;
  });
  return { db: { rpc, from }, state: () => state, writes, rpc };
}

let ip = 180;
function adminRequest(action: 'approve' | 'reject', options: { cookie?: string; origin?: string; reason?: string } = {}) {
  return new NextRequest('http://127.0.0.1:3100/api/admin/bookings', {
    method: 'POST', headers: { origin: options.origin || 'https://agenda.test', cookie: options.cookie ?? `${COOKIE}=${issueAdminSession()}`, 'x-forwarded-for': `198.51.100.${ip++}`, 'content-type': 'application/json' },
    body: JSON.stringify({ id: bookingId, action, reason: options.reason }),
  });
}
function publicRequest() {
  return new NextRequest('https://agenda.test/api/bookings', {
    method: 'POST', headers: { 'x-forwarded-for': `198.51.100.${ip++}`, 'content-type': 'application/json' },
    body: JSON.stringify({ idempotencyKey, date: '2027-12-01', time: '09:00', format: 'online', priority1: 'valor', priority2: 'branding', challenge: 'Validar proposta de valor', fullName: 'Pessoa Teste', startup: 'Startup Teste', email: 'person@example.test', whatsapp: '+55 (85) 99999-9999', privacy: true }),
  });
}

function calendar(options: { conflict?: boolean; insertFailure?: boolean } = {}) {
  return {
    freebusy: { query: vi.fn().mockResolvedValue({ data: { calendars: { primary: { busy: [] } } } }) },
    events: {
      get: vi.fn().mockRejectedValue({ code: 404 }),
      list: vi.fn().mockResolvedValue({ data: { items: options.conflict ? [{ id: 'other', start: { dateTime: startAt }, end: { dateTime: endAt } }] : [] } }),
      insert: vi.fn(options.insertFailure ? async () => { throw new Error('provider failure'); } : async () => ({ data: { id: idempotencyKey.replaceAll('-', ''), hangoutLink: 'https://meet.google.com/abc-defg-hij' } })),
      delete: vi.fn().mockResolvedValue({}),
    },
  };
}

describe('mentor approval workflow', () => {
  let store: ReturnType<typeof createStore>;
  let calendarClient: ReturnType<typeof calendar>;
  beforeEach(() => {
    vi.stubEnv('BOOKING_MODE', 'production');
    vi.stubEnv('BOOKING_TEST_EMAIL', '');
    vi.stubEnv('APP_URL', 'https://agenda.test');
    vi.stubEnv('ADMIN_SESSION_SECRET', 'test-session-secret-at-least-32-characters');
    vi.stubEnv('GOOGLE_CALENDAR_ID', 'primary');
    vi.stubEnv('RESEND_FROM', 'mentoria@example.test');
    vi.stubEnv('RESEND_API_KEY', 'test-key');
    vi.stubEnv('MENTOR_EMAIL', 'mentor@example.test');
    vi.stubEnv('BOOKING_APPROVAL_TTL_HOURS', '48');
    store = createStore(); calendarClient = calendar();
    mocks.getSupabase.mockReset().mockReturnValue(store.db);
    mocks.getCalendarClient.mockReset().mockResolvedValue(calendarClient);
    mocks.send.mockReset().mockResolvedValue({ error: null });
  });
  afterEach(() => vi.unstubAllEnvs());

  it('creates a pending request and sends no event or Meet before mentor approval', async () => {
    const response = await requestBooking(publicRequest());
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ approvalStatus: 'awaiting_approval', emailAccepted: true });
    expect(store.state()).toMatchObject({ status: 'pending', approval_status: 'awaiting_approval', provisioning_status: 'not_started', whatsapp: '+5585999999999' });
    expect(calendarClient.events.insert).not.toHaveBeenCalled();
    expect(calendarClient.events.get).not.toHaveBeenCalled();
    expect(mocks.send).toHaveBeenCalledTimes(2);
    expect(mocks.send.mock.calls[0][0].subject).toContain('solicitação');
    expect(mocks.send.mock.calls[1][0].subject).toContain('Nova solicitação de mentoria');
    expect(mocks.send.mock.calls[1][0].html).toContain('/admin');
    expect(mocks.send.mock.calls.every(([mail]) => !mail.text.includes('Google Meet:'))).toBe(true);
  });

  it('does not create or modify bookings through an unauthenticated decision request', async () => {
    expect((await decideBooking(adminRequest('approve', { cookie: '' }))).status).toBe(401);
    expect((await decideBooking(adminRequest('reject', { origin: 'https://attacker.test' }))).status).toBe(403);
    expect(mocks.getSupabase).not.toHaveBeenCalled();
  });

  it('approves once, rechecks the slot, creates one event and sends the Meet link only afterward', async () => {
    store = createStore({ initial: baseBooking }); mocks.getSupabase.mockReturnValue(store.db);
    const response = await decideBooking(adminRequest('approve'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ approvalStatus: 'approved', emailAccepted: true, meetUrl: 'https://meet.google.com/abc-defg-hij' });
    expect(store.state()).toMatchObject({ approval_status: 'approved', status: 'confirmed', provisioning_status: 'complete' });
    expect(calendarClient.freebusy.query).toHaveBeenCalledOnce();
    expect(calendarClient.events.insert).toHaveBeenCalledOnce();
    expect(calendarClient.events.insert).toHaveBeenCalledWith(expect.objectContaining({ sendUpdates: 'all', conferenceDataVersion: 1, requestBody: expect.objectContaining({ conferenceData: expect.any(Object) }) }), expect.any(Object));
  });

  it('rejects atomically, frees the slot and includes the optional reason without creating a Calendar event', async () => {
    store = createStore({ initial: baseBooking }); mocks.getSupabase.mockReturnValue(store.db);
    const response = await decideBooking(adminRequest('reject', { reason: 'Não há disponibilidade nesta semana.' }));
    expect(response.status).toBe(200);
    expect(store.state()).toMatchObject({ approval_status: 'rejected', status: 'cancelled', decision_note: 'Não há disponibilidade nesta semana.' });
    expect(calendarClient.events.insert).not.toHaveBeenCalled();
    expect(mocks.send).toHaveBeenCalledTimes(2);
    expect(mocks.send.mock.calls[0][0].text).toContain('Não há disponibilidade nesta semana.');
  });

  it('prevents two simultaneous approvals from provisioning duplicate events', async () => {
    store = createStore({ initial: baseBooking }); mocks.getSupabase.mockReturnValue(store.db);
    const responses = await Promise.all([decideBooking(adminRequest('approve')), decideBooking(adminRequest('approve'))]);
    expect(responses.map(response => response.status).sort()).toEqual([200, 409]);
    expect(calendarClient.events.insert).toHaveBeenCalledOnce();
  });

  it('keeps the request pending and retryable when Calendar provisioning fails', async () => {
    store = createStore({ initial: baseBooking }); mocks.getSupabase.mockReturnValue(store.db);
    calendarClient = calendar({ insertFailure: true }); mocks.getCalendarClient.mockResolvedValue(calendarClient);
    const response = await decideBooking(adminRequest('approve'));
    expect(response.status).toBe(503);
    expect(store.state()).toMatchObject({ status: 'pending', approval_status: 'awaiting_approval', provisioning_status: 'failed' });
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('does not approve when the Google Calendar recheck finds a new conflict', async () => {
    store = createStore({ initial: baseBooking }); mocks.getSupabase.mockReturnValue(store.db);
    calendarClient = calendar({ conflict: true }); mocks.getCalendarClient.mockResolvedValue(calendarClient);
    const response = await decideBooking(adminRequest('approve'));
    expect(response.status).toBe(409);
    expect(store.state()).toMatchObject({ status: 'pending', approval_status: 'awaiting_approval' });
    expect(calendarClient.events.insert).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it('never deletes a deterministic event when finalization has an uncertain database response', async () => {
    store = createStore({ initial: baseBooking }); mocks.getSupabase.mockReturnValue(store.db);
    const original = store.rpc.getMockImplementation()!;
    store.rpc.mockImplementation(async (name, args = {}) => {
      if (name === 'finish_booking_approval') {
        await original(name, args); // The commit succeeds but its response is lost.
        return { data: null, error: { message: 'connection interrupted' } } as never;
      }
      return original(name, args);
    });
    expect((await decideBooking(adminRequest('approve'))).status).toBe(503);
    expect(store.state()).toMatchObject({ status: 'confirmed', approval_status: 'approved' });
    expect(calendarClient.events.delete).not.toHaveBeenCalled();
  });

  it('keeps the event intact when an older lease fails after another operation takes ownership', async () => {
    store = createStore({ initial: baseBooking }); mocks.getSupabase.mockReturnValue(store.db);
    calendarClient.events.insert.mockImplementation(async () => {
      Object.assign(store.state()!, { approval_operation_id: 'new-operation', status: 'confirmed', approval_status: 'approved' });
      return { data: { id: idempotencyKey.replaceAll('-', ''), hangoutLink: 'https://meet.google.com/abc-defg-hij' } };
    });
    expect((await decideBooking(adminRequest('approve'))).status).toBe(503);
    expect(store.state()).toMatchObject({ status: 'confirmed', approval_operation_id: 'new-operation' });
    expect(calendarClient.events.delete).not.toHaveBeenCalled();
  });

  it('recovers an existing deterministic event without creating another one', async () => {
    store = createStore({ initial: baseBooking }); mocks.getSupabase.mockReturnValue(store.db);
    calendarClient.events.get.mockResolvedValue({ data: { id: idempotencyKey.replaceAll('-', ''), hangoutLink: 'https://meet.google.com/abc-defg-hij' } } as never);
    expect((await decideBooking(adminRequest('approve'))).status).toBe(200);
    expect(calendarClient.events.insert).not.toHaveBeenCalled();
    expect(calendarClient.events.delete).not.toHaveBeenCalled();
  });

  it('approves in-person sessions without requesting a Google Meet conference', async () => {
    store = createStore({ initial: { ...baseBooking, format: 'presencial' } }); mocks.getSupabase.mockReturnValue(store.db);
    expect((await decideBooking(adminRequest('approve'))).status).toBe(200);
    const parameters = calendarClient.events.insert.mock.calls[0] as unknown as [{ conferenceDataVersion: number; requestBody: { conferenceData?: unknown } }];
    expect(parameters[0].conferenceDataVersion).toBe(0);
    expect(parameters[0].requestBody.conferenceData).toBeUndefined();
  });

});
