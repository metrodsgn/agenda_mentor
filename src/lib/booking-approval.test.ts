import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ send: vi.fn(), invalidate: vi.fn() }));
vi.mock('./booking-email', () => ({ sendBookingEmail: mocks.send }));
vi.mock('./monthly-availability-cache', () => ({ invalidateMonthlyAvailabilityCache: mocks.invalidate }));
import { sweepBookingLifecycle } from './booking-approval';
import type { getSupabase } from './integrations';

const row = { id: 'expired-request', full_name: 'Pessoa Teste', startup_name: 'Startup Teste', email: 'pessoa@example.test', format: 'online', start_at: '2027-01-01T12:00:00Z', end_at: '2027-01-01T13:00:00Z' };
function database(rows = [row]) {
  const query = { update: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), then: (resolve: (value: unknown) => void) => Promise.resolve({ error: null }).then(resolve) };
  const rpc = vi.fn(async (name: string) => ({ data: name === 'complete_past_bookings' ? 0 : rows, error: null as unknown }));
  return { rpc, from: vi.fn(() => query), query };
}
describe('approval lifecycle recovery', () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.send.mockResolvedValue({ participant: true, mentor: true }); });
  it('frees expired slots and requests notifications without a Meet link', async () => {
    const db = database();
    expect(await sweepBookingLifecycle(db as unknown as ReturnType<typeof getSupabase>)).toBe(true);
    expect(mocks.invalidate).toHaveBeenCalledOnce();
    expect(mocks.send).toHaveBeenCalledWith(expect.objectContaining({ kind: 'expired', operationId: 'expired-expired-request' }));
    expect(mocks.send.mock.calls[0][0]).not.toHaveProperty('meetUrl');
    expect(db.query.update).toHaveBeenCalledWith({ expiration_email_accepted: true });
  });
  it('does not mark failed notification requests as accepted or undo expiry', async () => {
    const db = database(); mocks.send.mockResolvedValue({ participant: false, mentor: true });
    expect(await sweepBookingLifecycle(db as unknown as ReturnType<typeof getSupabase>)).toBe(true);
    expect(db.from).not.toHaveBeenCalled();
    expect(mocks.invalidate).toHaveBeenCalledOnce();
  });
  it('deduplicates rows using the same stable email operation identity', async () => {
    const db = database([row, row]);
    await sweepBookingLifecycle(db as unknown as ReturnType<typeof getSupabase>);
    expect(mocks.send).toHaveBeenCalledOnce();
  });
  it('fails closed when the database cannot expire requests', async () => {
    const db = database(); db.rpc.mockResolvedValue({ data: null as never, error: { code: 'unavailable' } });
    expect(await sweepBookingLifecycle(db as unknown as ReturnType<typeof getSupabase>)).toBe(false);
    expect(mocks.send).not.toHaveBeenCalled();
  });
});
