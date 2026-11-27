/** Deterministic fake Calendar adapter for integration-flow tests only. */
export type CalendarEvent = { id: string; start: number; end: number; requestKey: string };

export class MockCalendar {
  private events: CalendarEvent[] = [];
  private serial = 0;
  async freeBusy(start: number, end: number) {
    return this.events.filter(event => event.start < end && event.end > start).map(({ start: busyStart, end: busyEnd }) => ({ start: busyStart, end: busyEnd }));
  }
  async create(start: number, end: number, requestKey: string) {
    const existing = this.events.find(event => event.requestKey === requestKey);
    if (existing) return existing;
    if (this.events.some(event => event.start < end && event.end > start)) throw new Error('slot_conflict');
    const event = { id: `mock-event-${++this.serial}`, start, end, requestKey };
    this.events.push(event);
    return event;
  }
  async cancel(id: string) { this.events = this.events.filter(event => event.id !== id); }
  async reschedule(id: string, start: number, end: number) {
    const event = this.events.find(item => item.id === id);
    if (!event) throw new Error('event_not_found');
    if ((await this.freeBusy(start, end)).some(busy => busy.start !== event.start)) throw new Error('slot_conflict');
    event.start = start; event.end = end; return event;
  }
}
