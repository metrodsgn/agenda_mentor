import { describe, expect, it } from 'vitest';
import { makeDemoSlots, validateBooking, type BookingInput } from './booking';

const futureWeekday = () => {
  const date = new Date(); date.setDate(date.getDate() + 14);
  while (date.getDay() === 0 || date.getDay() === 6) date.setDate(date.getDate() + 1);
  return date.toLocaleDateString('en-CA', { timeZone: 'America/Fortaleza' });
};
const base = (date: string): BookingInput => ({ date, time: '09:00', format: 'online', priority1: 'valor', priority2: 'branding', challenge: '', fullName: 'Pessoa Exemplo', startup: 'Exemplo Tech', email: 'teste@example.com', whatsapp: '85999990000' });

describe('booking demo rules', () => {
  it('offers fictional slots only on future weekdays', () => {
    const date = futureWeekday();
    expect(makeDemoSlots(date)).toContain('09:00');
    expect(makeDemoSlots('2025-01-01')).toEqual([]);
  });
  it('validates the booking and timezone contract', () => {
    const date = futureWeekday();
    expect(validateBooking(base(date))).toMatchObject({ mentor: 'Humberto Mascarenhas', duration: 60, timezone: 'America/Fortaleza' });
  });
  it('rejects duplicate axes and occupied times', () => {
    const date = futureWeekday();
    expect(() => validateBooking({ ...base(date), priority2: 'valor' })).toThrow('Selecione dois eixos diferentes');
    expect(() => validateBooking(base(date), [{ ...base(date), id: '1', status: 'confirmed', createdAt: '', demo: true }])).toThrow('acabou de ser reservado');
  });
});
