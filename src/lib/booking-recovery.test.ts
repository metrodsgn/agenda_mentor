import { describe, expect, it, vi } from 'vitest';
import { bookingEventId, reconcileAbandonedBookings } from './booking-recovery';
import type { getCalendarClient, getSupabase } from './integrations';

const key = '123e4567-e89b-42d3-a456-426614174000';
const tombstone = { id: 'cancelled-id', idempotency_key: key, google_event_id: null };

function database(rpc: ReturnType<typeof vi.fn>) {
  return { rpc } as unknown as ReturnType<typeof getSupabase>;
}
function calendar(remove: ReturnType<typeof vi.fn>) {
  return { events: { delete: remove } } as unknown as Awaited<ReturnType<typeof getCalendarClient>>;
}

describe('abandoned booking reconciliation', () => {
  it('uses the durable claim and deletes deterministic and linked events', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [{ ...tombstone, google_event_id: 'legacy-event' }], error: null });
    const remove = vi.fn().mockResolvedValue({});
    expect(await reconcileAbandonedBookings(database(rpc), calendar(remove))).toBe(true);
    expect(rpc).toHaveBeenCalledWith('claim_abandoned_booking_cleanup');
    expect(remove).toHaveBeenCalledWith(expect.objectContaining({ eventId: bookingEventId(key) }), expect.any(Object));
    expect(remove).toHaveBeenCalledWith(expect.objectContaining({ eventId: 'legacy-event' }), expect.any(Object));
  });

  it.each([404, 410])('treats Calendar %i as deleted and rechecks a tombstone for late events', async code => {
    const rpc = vi.fn().mockResolvedValue({ data: [tombstone], error: null });
    const remove = vi.fn().mockRejectedValueOnce({ code }).mockResolvedValueOnce({});
    const db = database(rpc);
    const api = calendar(remove);
    expect(await reconcileAbandonedBookings(db, api)).toBe(true);
    // A later batch still includes the tombstone even after an earlier not-found.
    expect(await reconcileAbandonedBookings(db, api)).toBe(true);
    expect(remove).toHaveBeenCalledTimes(2);
  });

  it('fails closed on database errors without touching Calendar', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { code: 'unavailable' } });
    const remove = vi.fn();
    expect(await reconcileAbandonedBookings(database(rpc), calendar(remove))).toBe(false);
    expect(remove).not.toHaveBeenCalled();
  });

  it('leaves failed Calendar cleanup discoverable for a subsequent batch', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [tombstone], error: null });
    const remove = vi.fn().mockRejectedValueOnce({ code: 503 }).mockResolvedValueOnce({});
    expect(await reconcileAbandonedBookings(database(rpc), calendar(remove))).toBe(false);
    expect(await reconcileAbandonedBookings(database(rpc), calendar(remove))).toBe(true);
  });
});
