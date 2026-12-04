import { AXES, DURATION_MINUTES, MENTOR, TZ } from './constants';

export type BookingInput = {
  date: string; time: string; format: 'online' | 'presencial'; priority1: string; priority2: string;
  challenge?: string; fullName: string; startup: string; email: string; whatsapp?: string;
};
export type Booking = BookingInput & { id: string; status: 'pending' | 'confirmed' | 'cancelled'; approvalStatus?: 'awaiting_approval' | 'approved' | 'rejected' | 'expired' | 'cancelled' | 'completed'; approvalExpiresAt?: string; createdAt: string; demo: boolean; decisionNote?: string | null };

export function makeDemoSlots(date: string) {
  const day = new Date(`${date}T12:00:00-03:00`).getDay();
  if (day === 0 || day === 6 || date < new Date().toLocaleDateString('en-CA', { timeZone: TZ })) return [];
  return ['09:00', '10:30', '14:00', '15:30'].filter((slot) => {
    const start = new Date(`${date}T${slot}:00-03:00`);
    return start.getTime() > Date.now();
  });
}

export function validateBooking(input: BookingInput, occupied: Booking[] = [], availableSlots = makeDemoSlots(input.date)) {
  if (!input.fullName.trim() || !input.startup.trim() || !/^\S+@\S+\.\S+$/.test(input.email)) throw new Error('Confira seu nome, startup e e-mail.');
  if (input.whatsapp && !input.whatsapp.replace(/\D/g, '').match(/^\d{10,13}$/)) throw new Error('Informe um WhatsApp válido com DDD.');
  if (!AXES.some((axis) => axis.id === input.priority1) || !AXES.some((axis) => axis.id === input.priority2) || input.priority1 === input.priority2) throw new Error('Selecione dois eixos diferentes.');
  if (!availableSlots.includes(input.time)) throw new Error('Esse horário não está mais disponível. Escolha outro horário.');
  if (occupied.some((booking) => (booking.status === 'confirmed' || booking.status === 'pending') && booking.date === input.date && booking.time === input.time)) throw new Error('Esse horário acabou de ser reservado. Escolha outro horário.');
  return { mentor: MENTOR, duration: DURATION_MINUTES, timezone: TZ };
}
