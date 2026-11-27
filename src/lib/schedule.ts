export function isAllowedSlot(date: string, time: string, availability: Record<string,string[]>, bufferMinutes: number, availabilityOverrides: Record<string,string[]> = {}) {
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
