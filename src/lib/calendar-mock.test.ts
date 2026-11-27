import { describe, expect, it } from 'vitest';
import { MockCalendar } from './calendar-mock';

describe('Google Calendar adapter mock', () => {
  it('hides event details and returns only busy ranges', async () => {
    const calendar = new MockCalendar();
    await calendar.create(100, 160, 'first');
    expect(await calendar.freeBusy(90, 200)).toEqual([{ start: 100, end: 160 }]);
  });
  it('makes duplicate requests idempotent and rejects concurrent overlaps', async () => {
    const calendar = new MockCalendar();
    const [one, duplicate] = await Promise.all([calendar.create(100, 160, 'same-request'), calendar.create(100, 160, 'same-request')]);
    expect(one.id).toBe(duplicate.id);
    await expect(calendar.create(130, 190, 'another-request')).rejects.toThrow('slot_conflict');
  });
  it('supports cancellation and rescheduling', async () => {
    const calendar = new MockCalendar();
    const event = await calendar.create(100, 160, 'first');
    await calendar.reschedule(event.id, 200, 260);
    expect(await calendar.freeBusy(200, 260)).toHaveLength(1);
    await calendar.cancel(event.id);
    expect(await calendar.freeBusy(200, 260)).toEqual([]);
  });
});
