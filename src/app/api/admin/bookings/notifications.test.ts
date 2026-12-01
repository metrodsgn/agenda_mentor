import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { COOKIE, issueAdminSession } from '@/lib/admin-auth';

const mocks = vi.hoisted(() => ({ getSupabase: vi.fn(), getCalendarClient: vi.fn(), send: vi.fn() }));
vi.mock('@/lib/integrations', () => ({ getSupabase: mocks.getSupabase, getCalendarClient: mocks.getCalendarClient }));
vi.mock('resend', () => ({ Resend: class { emails = { send: mocks.send }; } }));
import { DELETE, PATCH } from './route';

const id = '123e4567-e89b-42d3-a456-426614174000';
const original = {
  id, google_event_id: 'event-id', start_at: '2027-02-01T12:00:00.000Z', end_at: '2027-02-01T13:00:00.000Z',
  status: 'confirmed', approval_status: 'approved', idempotency_key: '123e4567-e89b-42d3-a456-426614174001', full_name: 'Pessoa Teste', startup_name: 'Startup Teste', email: 'person@example.test',
  format: 'online', meet_url: 'https://meet.google.com/old-room-url',
};
const newStart = '2027-02-01T14:00:00.000Z';
const newEnd = '2027-02-01T15:00:00.000Z';
const newLink = 'https://meet.google.com/new-room-url';

type Row = Record<string, unknown>;
type QueryResult = { data: Row | null; error: { code: string } | null };
function database(options: { lostClaim?: boolean; linkFailure?: boolean } = {}) {
  const state: Row = { ...original };
  const writes: Row[] = [];
  const db = {
    from(table: string) {
      const filters: ((row: Row) => boolean)[] = [];
      let payload: Row | null = null;
      const execute = (): QueryResult => {
        if (table === 'mentor_settings') return { data: { availability: { '1': ['09:00-17:00'] }, session_buffer_minutes: 0 }, error: null };
        if (!filters.every(filter => filter(state))) return { data: null, error: null };
        if (payload) {
          if (options.lostClaim && !('meet_url' in payload)) return { data: null, error: null };
          if (options.linkFailure && 'meet_url' in payload) return { data: null, error: { code: 'unavailable' } };
          writes.push({ ...payload });
          Object.assign(state, payload);
        }
        return { data: { ...state }, error: null };
      };
      const query = {
        select() { return this; },
        update(value: Row) { payload = value; return this; },
        eq(column: string, value: unknown) { filters.push(row => row[column] === value); return this; },
        neq(column: string, value: unknown) { filters.push(row => row[column] !== value); return this; },
        in(column: string, values: unknown[]) { filters.push(row => values.includes(row[column])); return this; },
        lt(column: string, value: string) { filters.push(row => String(row[column]) < value); return this; },
        gt(column: string, value: string) { filters.push(row => String(row[column]) > value); return this; },
        limit() { return this; },
        single: async () => execute(),
        maybeSingle: async () => execute(),
        then(resolve: (value: QueryResult) => unknown, reject?: (reason: unknown) => unknown) { return Promise.resolve(execute()).then(resolve, reject); },
      };
      return query;
    },
  };
  return { db, state, writes };
}

function request(method: 'PATCH' | 'DELETE', payload?: Record<string, unknown>, options: { cookie?: string; origin?: string } = {}) {
  const cookie = options.cookie ?? `${COOKIE}=${issueAdminSession()}`;
  return new NextRequest('http://127.0.0.1:3100/api/admin/bookings', { method,
    headers: { origin: options.origin ?? 'https://agenda.test', cookie, 'content-type': 'application/json' },
    body: JSON.stringify(payload ?? (method === 'DELETE' ? { id } : { id, date: '2027-02-01', time: '11:00' })),
  });
}

describe('administrative booking notifications', () => {
  let store: ReturnType<typeof database>;
  let calendar: { events: { list: ReturnType<typeof vi.fn>; patch: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn> } };
  beforeEach(() => {
    vi.stubEnv('BOOKING_MODE', 'production');
    vi.stubEnv('BOOKING_TEST_EMAIL', 'person@example.test');
    vi.stubEnv('APP_URL', 'https://agenda.test');
    vi.stubEnv('ADMIN_SESSION_SECRET', 'test-session-secret-at-least-32-characters');
    vi.stubEnv('GOOGLE_CALENDAR_ID', 'primary');
    vi.stubEnv('RESEND_FROM', 'mentoria@example.test');
    vi.stubEnv('RESEND_API_KEY', 'test-key');
    vi.stubEnv('MENTOR_EMAIL', 'mentor@example.test');
    store = database();
    calendar = { events: { list: vi.fn().mockResolvedValue({ data: { items: [] } }), patch: vi.fn().mockResolvedValue({ data: { hangoutLink: newLink } }), delete: vi.fn().mockResolvedValue({}) } };
    mocks.getSupabase.mockReset().mockReturnValue(store.db);
    mocks.getCalendarClient.mockReset().mockResolvedValue(calendar);
    mocks.send.mockReset().mockResolvedValue({ error: null });
  });
  afterEach(() => vi.unstubAllEnvs());

  it('notifies both recipients with old/new times and the updated Meet link after rescheduling', async () => {
    const response = await PATCH(request('PATCH'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, emailAccepted: true, meetUrl: newLink });
    expect(calendar.events.patch).toHaveBeenCalledWith(expect.objectContaining({ sendUpdates: 'all', conferenceDataVersion: 1 }), expect.any(Object));
    expect(store.state).toMatchObject({ start_at: newStart, end_at: newEnd, meet_url: newLink });
    expect(mocks.send).toHaveBeenCalledTimes(2);
    const mail = mocks.send.mock.calls[0][0];
    expect(mail.text).toContain('Horário anterior:');
    expect(mail.text).toContain('09:00 às 10:00');
    expect(mail.text).toContain('11:00 às 12:00');
    expect(mail.text).toContain(newLink);
    expect(mail.html).not.toContain(original.meet_url);
    expect(mocks.send.mock.calls.map(([value]) => value.to)).toEqual([['person@example.test'], ['mentor@example.test']]);
  });

  it('notifies Calendar guests and both recipients after cancellation without offering an obsolete Meet link', async () => {
    const response = await DELETE(request('DELETE'));
    expect(await response.json()).toMatchObject({ ok: true, emailAccepted: true });
    expect(store.state.status).toBe('cancelled');
    expect(calendar.events.delete).toHaveBeenCalledWith(expect.objectContaining({ sendUpdates: 'all' }), expect.any(Object));
    expect(mocks.send).toHaveBeenCalledTimes(2);
    expect(mocks.send.mock.calls[0][0].text).toContain('cancelada');
    expect(mocks.send.mock.calls[0][0].html).not.toContain(original.meet_url);
  });

  it.each(['PATCH', 'DELETE'] as const)('keeps a successful %s when Resend throws', async method => {
    mocks.send.mockRejectedValue(new Error('private provider details'));
    const response = await (method === 'PATCH' ? PATCH(request(method)) : DELETE(request(method)));
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result).toMatchObject({ ok: true, emailAccepted: false });
    expect(result.warning).toBeTruthy();
    expect(JSON.stringify(result)).not.toContain('private provider details');
    expect(store.state.status).toBe(method === 'DELETE' ? 'cancelled' : 'confirmed');
    if (method === 'PATCH') expect(store.state.start_at).toBe(newStart);
    expect(store.writes).not.toContainEqual({ start_at: original.start_at, end_at: original.end_at });
    expect(store.writes).not.toContainEqual({ status: 'confirmed' });
  });

  it('reports partial delivery while still attempting both addresses', async () => {
    mocks.send.mockResolvedValueOnce({ error: { message: 'provider failure' } }).mockResolvedValueOnce({ error: null });
    const result = await (await DELETE(request('DELETE'))).json();
    expect(result).toMatchObject({ ok: true, emailAccepted: false, delivery: { participant: false, mentor: true } });
    expect(store.state.status).toBe('cancelled');
    expect(mocks.send).toHaveBeenCalledTimes(2);
  });

  it.each(['PATCH', 'DELETE'] as const)('does not duplicate emails or Calendar updates when %s is repeated', async method => {
    const handler = method === 'PATCH' ? PATCH : DELETE;
    expect((await handler(request(method))).status).toBe(200);
    expect(await (await handler(request(method))).json()).toEqual({ ok: true, unchanged: true });
    expect(mocks.send).toHaveBeenCalledTimes(2);
    expect(method === 'PATCH' ? calendar.events.patch : calendar.events.delete).toHaveBeenCalledOnce();
  });

  it('does not send a notification if another request wins the conditional update', async () => {
    mocks.getSupabase.mockReturnValue(database({ lostClaim: true }).db);
    expect((await PATCH(request('PATCH'))).status).toBe(409);
    expect(calendar.events.patch).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('only sends once per recipient when simultaneous reschedules read the same old state', async () => {
    const responses = await Promise.all([PATCH(request('PATCH')), PATCH(request('PATCH'))]);
    expect(responses.map(response => response.status).sort()).toEqual([200, 409]);
    expect(calendar.events.patch).toHaveBeenCalledOnce();
    expect(mocks.send).toHaveBeenCalledTimes(2);
  });

  it.each(['PATCH', 'DELETE'] as const)('does not send emails if the Calendar %s fails', async method => {
    (method === 'PATCH' ? calendar.events.patch : calendar.events.delete).mockRejectedValue({ code: 503 });
    const response = await (method === 'PATCH' ? PATCH(request(method)) : DELETE(request(method)));
    expect(response.status).toBe(502);
    expect(mocks.send).not.toHaveBeenCalled();
    expect(store.state).toMatchObject({ status: 'confirmed', start_at: original.start_at });
  });

  it('does not restore a cancelled booking if Google reports that the event is already gone', async () => {
    calendar.events.delete.mockRejectedValue({ code: 410 });
    expect((await DELETE(request('DELETE'))).status).toBe(200);
    expect(store.state.status).toBe('cancelled');
    expect(mocks.send).toHaveBeenCalledTimes(2);
  });

  it('does not undo a Calendar reschedule when saving the new Meet link fails', async () => {
    const store = database({ linkFailure: true });
    mocks.getSupabase.mockReturnValue(store.db);
    const response = await PATCH(request('PATCH'));
    expect(await response.json()).toMatchObject({ ok: true, meetUrl: newLink, warning: expect.stringContaining('link do Meet') });
    expect(store.state.start_at).toBe(newStart);
    expect(mocks.send.mock.calls[0][0].text).toContain(newLink);
  });

  it('rejects invalid sessions and origins without accessing integrations', async () => {
    expect((await PATCH(request('PATCH', undefined, { cookie: '' }))).status).toBe(401);
    expect((await DELETE(request('DELETE', undefined, { origin: 'https://attacker.test' }))).status).toBe(403);
    expect(mocks.getSupabase).not.toHaveBeenCalled();
    expect(mocks.getCalendarClient).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('keeps demo mutations free of real notifications and integration calls', async () => {
    vi.stubEnv('BOOKING_MODE', 'demo');
    expect((await PATCH(request('PATCH'))).status).toBe(409);
    expect((await DELETE(request('DELETE'))).status).toBe(409);
    expect(mocks.getSupabase).not.toHaveBeenCalled();
    expect(mocks.getCalendarClient).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });
});
