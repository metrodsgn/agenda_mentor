'use client';

import type { AvailableDays } from '@/lib/calendar-month';
import { NoticeAlert } from '@/components/ui/notice-alert';

type Props = {
  month: Date;
  selectedDate: string;
  days: AvailableDays;
  now: number;
  loading: boolean;
  error: string;
  onMonthChange: (offset: number) => void;
  onSelectDate: (date: string) => void;
  onRetry: () => void;
};

export function BookingCalendar({ month, selectedDate, days, now, loading, error, onMonthChange, onSelectDate, onRetry }: Props) {
  const monthKey = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}`;
  const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const offset = new Date(month.getFullYear(), month.getMonth(), 1).getDay();
  const today = now ? new Date(now).toLocaleDateString('en-CA', { timeZone: 'America/Fortaleza' }) : '';
  return <div className="calendar public-booking-calendar" aria-busy={loading}>
    <div className="calendar-head"><h3>{month.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}</h3><div>
      <button type="button" aria-label="Mês anterior" onClick={() => onMonthChange(-1)}>‹</button>
      <button type="button" aria-label="Próximo mês" onClick={() => onMonthChange(1)}>›</button>
    </div></div>
    <div className="calendar-grid">
      {['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map((day, index) => <span className="weekday" key={`${day}${index}`}>{day}</span>)}
      {Array.from({ length: offset }, (_, index) => <span key={`blank${index}`} />)}
      {Array.from({ length: count }, (_, index) => {
        const day = index + 1;
        const candidate = `${monthKey}-${String(day).padStart(2, '0')}`;
        const available = !loading && !error && now > 0 && candidate >= today
          && (days[candidate] || []).some(time => new Date(`${candidate}T${time}:00-03:00`).getTime() > now);
        return <button type="button" className={`day ${available && selectedDate === candidate ? 'selected' : ''}`}
          disabled={!available} key={candidate} aria-pressed={available && selectedDate === candidate}
          aria-label={`${day} de ${month.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}${available ? ', possui horários disponíveis' : ', indisponível'}`}
          onClick={() => { if (available) onSelectDate(candidate); }}>
          <span>{day}</span>{available && <span className="admin-hours-day-indicator public-day-indicator" aria-hidden="true" />}
        </button>;
      })}
    </div>
    <p className="public-calendar-legend muted"><span className="public-calendar-legend-mark" aria-hidden="true" />Dias com horários disponíveis</p>
    {loading ? <div className="public-calendar-status muted" role="status">Carregando horários…</div> : error ? <NoticeAlert tone="destructive" title="Não foi possível carregar o calendário" description={error} compact><button type="button" onClick={onRetry}>Tentar novamente</button></NoticeAlert> : null}
    <p className="calendar-timezone muted">Horário de Fortaleza (GMT−3)</p>
  </div>;
}
