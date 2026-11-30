export function isValidIsoDate(date: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return false;
  const [, year, month, day] = match;
  const parsed = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return parsed.getUTCFullYear() === Number(year) && parsed.getUTCMonth() === Number(month) - 1 && parsed.getUTCDate() === Number(day);
}

export function isValidClockTime(time: string) {
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time);
}

export function isAllowedSlot(date: string, time: string, availability: Record<string,string[]>, bufferMinutes: number, availabilityOverrides: Record<string,string[]> = {}) {
  if (!isValidIsoDate(date) || !isValidClockTime(time) || !Number.isInteger(bufferMinutes) || bufferMinutes < 0 || bufferMinutes > 180) return false;
  const weekday=String(new Date(`${date}T12:00:00-03:00`).getDay());
  const windows=availabilityOverrides[date]??availability[weekday]??[];
  const [hour,minute]=time.split(':').map(Number); const start=hour*60+minute; const duration=60; const cadence=duration+bufferMinutes;
  return windows.some(window=>{
    const [from,to]=window.split('-'); if(!from||!to)return false;
    const [fromHour,fromMinute]=from.split(':').map(Number); const [toHour,toMinute]=to.split(':').map(Number);
    const opening=fromHour*60+fromMinute; const closing=toHour*60+toMinute;
    return start>=opening && start+duration<=closing && (start-opening)%cadence===0;
  });
}
