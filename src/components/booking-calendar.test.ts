// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { BookingCalendar } from './booking-calendar';

afterEach(cleanup);
const base = {
  month: new Date(2027, 1, 1), selectedDate: '', days: { '2027-02-15': ['09:00'] },
  now: new Date('2027-02-10T12:00:00Z').getTime(), loading: false, error: '',
  onMonthChange: vi.fn(), onSelectDate: vi.fn(), onRetry: vi.fn(),
};

describe('public calendar available-day indicators', () => {
  it('marks only a day with a future slot and disables other days', () => {
    const onSelectDate = vi.fn();
    const view = render(createElement(BookingCalendar, { ...base, onSelectDate }));
    const available = view.getByRole('button', { name: /^15 de fevereiro/ }) as HTMLButtonElement;
    const empty = view.getByRole('button', { name: /^16 de fevereiro/ }) as HTMLButtonElement;
    expect(available.disabled).toBe(false);
    expect(empty.disabled).toBe(true);
    expect(view.container.querySelectorAll('.public-day-indicator')).toHaveLength(1);
    expect(available.querySelector('.public-day-indicator')).not.toBeNull();
    fireEvent.click(empty);
    expect(onSelectDate).not.toHaveBeenCalled();
    fireEvent.click(available);
    expect(onSelectDate).toHaveBeenCalledWith('2027-02-15');
    expect(view.getByText('Dias com horários disponíveis')).toBeTruthy();
  });

  it('disables past dates even if stale data still contains slots for them', () => {
    const view = render(createElement(BookingCalendar, { ...base, days: { '2027-02-01': ['09:00'] } }));
    expect((view.getByRole('button', { name: /^1 de fevereiro/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(view.container.querySelectorAll('.public-day-indicator')).toHaveLength(0);
  });

  it('removes the indicator and selection when the last available slot is booked', () => {
    const view = render(createElement(BookingCalendar, { ...base, selectedDate: '2027-02-15' }));
    view.rerender(createElement(BookingCalendar, { ...base, selectedDate: '2027-02-15', days: { '2027-02-15': [] } }));
    const day = view.getByRole('button', { name: /^15 de fevereiro/ }) as HTMLButtonElement;
    expect(day.disabled).toBe(true);
    expect(day.classList.contains('selected')).toBe(false);
    expect(view.container.querySelectorAll('.public-day-indicator')).toHaveLength(0);
  });

  it('does not show availability while loading or after a failed refresh', () => {
    const view = render(createElement(BookingCalendar, { ...base, loading: true }));
    expect(view.getByRole('status').textContent).toContain('Carregando horários');
    expect(view.container.querySelectorAll('.public-day-indicator')).toHaveLength(0);
    view.rerender(createElement(BookingCalendar, { ...base, error: 'Consulta indisponível' }));
    expect(view.getByRole('status').textContent).toContain('Consulta indisponível');
    expect(view.container.querySelectorAll('.public-day-indicator')).toHaveLength(0);
    expect((view.getByRole('button', { name: /^15 de fevereiro/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('retains accessible navigation between months', () => {
    const onMonthChange = vi.fn();
    const view = render(createElement(BookingCalendar, { ...base, onMonthChange }));
    fireEvent.click(view.getByRole('button', { name: 'Próximo mês' }));
    fireEvent.click(view.getByRole('button', { name: 'Mês anterior' }));
    expect(onMonthChange.mock.calls).toEqual([[1], [-1]]);
  });
});
