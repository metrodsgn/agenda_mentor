'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { AdminModal } from '@/components/ui/admin-modal';
import { FlowButton } from '@/components/ui/flow-button';
import Script from 'next/script';
import { usePathname, useRouter } from 'next/navigation';
import { AXES, DURATION_MINUTES, MENTOR } from '@/lib/constants';
import { BookingCalendar } from '@/components/booking-calendar';
import { datesInMonth, fortalezaMonth, type AvailableDays } from '@/lib/calendar-month';
import { isValidClockTime } from '@/lib/schedule';
import { useMonthlyAvailability } from '@/lib/use-monthly-availability';
import { type Booking, type BookingInput, validateBooking } from '@/lib/booking';
import { brazilianMobileSchema, caretPositionForDigitCount, emailSchema, formatBrazilianMobile, fullNameSchema, normalizeBrazilianMobile, startupNameSchema, suggestEmailCorrection } from '@/lib/contact-validation';

declare global { interface Window { turnstile?: { render:(element:HTMLElement,options:{sitekey:string;callback:(token:string)=>void;'expired-callback'?:()=>void})=>string } } }

const weekdays = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
const EMPTY_DEMO_BOOKINGS: Booking[] = [];
const getServerDemoBookings = () => EMPTY_DEMO_BOOKINGS;
const DEMO_SETTINGS_EVENT = 'mentoria-demo-settings-updated';
let demoSettingsRaw: string | null | undefined;
let demoSettingsSnapshot: {availability?:Record<string,string[]>;availabilityOverrides?:Record<string,string[]>;buffer?:number;blockedDates?:string[]}|null = null;
const getDemoSettings = () => { if(typeof window==='undefined')return null; const raw=localStorage.getItem('mentoria-demo-settings-v1'); if(raw===demoSettingsRaw)return demoSettingsSnapshot; demoSettingsRaw=raw; try{demoSettingsSnapshot=raw?JSON.parse(raw):null}catch{demoSettingsSnapshot=null} return demoSettingsSnapshot; };
const saveDemoSettings = (value: NonNullable<typeof demoSettingsSnapshot>) => { const raw=JSON.stringify(value); localStorage.setItem('mentoria-demo-settings-v1',raw); demoSettingsRaw=raw; demoSettingsSnapshot=value; window.dispatchEvent(new Event(DEMO_SETTINGS_EVENT)); };
const subscribeDemoSettings = (callback:()=>void) => { if(typeof window==='undefined')return ()=>{}; window.addEventListener(DEMO_SETTINGS_EVENT,callback); return ()=>window.removeEventListener(DEMO_SETTINGS_EVENT,callback); };
const DEMO_BOOKINGS_EVENT = 'mentoria-demo-bookings-updated';
let demoBookingsRaw: string | null | undefined;
let demoBookingsSnapshot: Booking[] = [];
const getDemoBookings = () => { if(typeof window==='undefined')return []; const raw=localStorage.getItem('mentoria-demo-bookings-v1'); if(raw===demoBookingsRaw)return demoBookingsSnapshot; demoBookingsRaw=raw; try{demoBookingsSnapshot=raw?JSON.parse(raw):[]}catch{demoBookingsSnapshot=[]} return demoBookingsSnapshot; };
const subscribeDemoBookings = (callback:()=>void) => { if(typeof window==='undefined')return ()=>{}; window.addEventListener(DEMO_BOOKINGS_EVENT,callback); return ()=>window.removeEventListener(DEMO_BOOKINGS_EVENT,callback); };
const fmtDate = (date: string) => new Date(`${date}T12:00:00-03:00`).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Fortaleza' });
const weekdayKeyForDate = (date: string) => String(['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].indexOf(new Date(`${date}T12:00:00-03:00`).toLocaleDateString('en-US',{weekday:'short',timeZone:'America/Fortaleza'})));

function Icon({ name }: { name: string }) {
  return <span aria-hidden="true" className="icon">{name === 'arrow' ? '↗' : name === 'back' ? '←' : name === 'check' ? '✓' : '＋'}</span>;
}

export default function BookingApp() {
  const router = useRouter();
  const isAdmin = usePathname().startsWith('/admin');
  const [step, setStep] = useState(1);
  const [submissionPending, setSubmissionPending] = useState(false);
  const submissionLock = useRef(false);
  const submissionIdentity = useRef<{ payload: string; key: string } | null>(null);
  const [month, setMonth] = useState(() => fortalezaMonth(Date.now()));
  const [hoursDate, setHoursDate] = useState('');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [format, setFormat] = useState<'online' | 'presencial'>('online');
  const [priority1, setPriority1] = useState('');
  const [priority2, setPriority2] = useState('');
  const [challenge, setChallenge] = useState('');
  const challengeRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const field = challengeRef.current;
    if (!field) return;
    field.style.height = 'auto';
    field.style.height = `${field.scrollHeight}px`;
  }, [challenge]);
  const [fullName, setFullName] = useState('');
  const [startup, setStartup] = useState('');
  const [email, setEmail] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [touchedFields, setTouchedFields] = useState<Record<string, boolean>>({});
  const [emailSuggestion, setEmailSuggestion] = useState<string | null>(null);
  const [privacy, setPrivacy] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState('');
  const [confirmationMessage, setConfirmationMessage] = useState('');
  const [confirmationEmailMessage, setConfirmationEmailMessage] = useState('');
  const turnstileRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [adminAuth, setAdminAuth] = useState<boolean | null>(null);
  const [adminLoginPending, setAdminLoginPending] = useState(false);
  const [adminPassword, setAdminPassword] = useState('');
  const [adminError, setAdminError] = useState('');
  const [availability, setAvailability] = useState<Record<string,string[]>>({ '1':['09:00-12:00','13:00-17:00'],'2':['09:00-12:00','13:00-17:00'],'3':['09:00-12:00','13:00-17:00'],'4':['09:00-12:00','13:00-17:00'],'5':['09:00-12:00','13:00-17:00'] });
  const [availabilityOverrides, setAvailabilityOverrides] = useState<Record<string,string[]>>({});
  const [buffer, setBuffer] = useState(30);
  const [blockedDates, setBlockedDates] = useState<string[]>([]);
  const [blockedDateInput, setBlockedDateInput] = useState('');
  const [settingsMessage, setSettingsMessage] = useState('');
  const [settingsPending, setSettingsPending] = useState(false);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [settingsLoadError, setSettingsLoadError] = useState('');
  const [bookingsLoaded, setBookingsLoaded] = useState(false);
  const [bookingsLoadError, setBookingsLoadError] = useState('');
  const [actionPendingId, setActionPendingId] = useState('');
  const [notificationMessage, setNotificationMessage] = useState('');
  const [bookingQuery, setBookingQuery] = useState('');
  const [bookingView, setBookingView] = useState<'pending' | 'upcoming' | 'all' | 'completed' | 'rejected' | 'cancelled' | 'expired'>('pending');
  const decisionLock = useRef(false);
  const [decisionTarget, setDecisionTarget] = useState<Booking | null>(null);
  const [decisionAction, setDecisionAction] = useState<'approve' | 'reject'>('approve');
  const [decisionReason, setDecisionReason] = useState('');
  const [expandedBookingId, setExpandedBookingId] = useState<string | null>(null);
  const [rescheduleTarget, setRescheduleTarget] = useState<Booking | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState('');
  const [rescheduleTime, setRescheduleTime] = useState('');
  const [rescheduleSlots, setRescheduleSlots] = useState<string[]>([]);
  const [rescheduleSlotsDate, setRescheduleSlotsDate] = useState('');
  const [reschedulePending, setReschedulePending] = useState(false);
  const [rescheduleError, setRescheduleError] = useState('');
  const [googleConnection, setGoogleConnection] = useState<{ configured: boolean; connected: boolean; state?: string; error?: string; email?: string | null } | null>(null);
  const [mentorEmail, setMentorEmail] = useState('');
  const [mentorEmailPending, setMentorEmailPending] = useState(false);
  const [mentorEmailMessage, setMentorEmailMessage] = useState('');
  const [googleActionPending, setGoogleActionPending] = useState(false);
  const demoMode = process.env.NEXT_PUBLIC_BOOKING_MODE !== 'production';
  const monthKey = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}`;
  const monthlyAvailability = useMonthlyAvailability(monthKey, !demoMode && !isAdmin && step !== 4);
  const [testMode, setTestMode] = useState(false);
  const [testAuthorizationPending, setTestAuthorizationPending] = useState(false);
  const [testAuthorizationError, setTestAuthorizationError] = useState('');
  const environmentNotice = testMode
    ? (demoMode ? 'Ambiente de testes · demonstração · nenhuma reserva será enviada' : 'Ambiente de testes · reservas reais restritas · autorize o teste no painel')
    : (demoMode ? 'Demonstração · horários fictícios · nenhuma reserva será enviada' : 'Agendamento online · America/Fortaleza');
  const settingsReady = demoMode || settingsLoaded;
  const settingsLoading = isAdmin && adminAuth === true && !demoMode && !settingsLoaded;
  const bookingsLoading = isAdmin && adminAuth === true && !demoMode && !bookingsLoaded;
  const savedDemoBookings = useSyncExternalStore(subscribeDemoBookings,getDemoBookings,getServerDemoBookings);
  const records = demoMode ? savedDemoBookings : bookings;
  const savedDemoSettings = useSyncExternalStore(subscribeDemoSettings,getDemoSettings,()=>null);
  const effectiveAvailability = demoMode ? (savedDemoSettings?.availability ?? availability) : availability;
  const effectiveAvailabilityOverrides = demoMode ? (savedDemoSettings?.availabilityOverrides ?? availabilityOverrides) : availabilityOverrides;
  const effectiveBuffer = demoMode ? (savedDemoSettings?.buffer ?? buffer) : buffer;
  const effectiveBlockedDates = demoMode && Array.isArray(savedDemoSettings?.blockedDates) ? savedDemoSettings.blockedDates : blockedDates;
  const pendingRequests = records.filter(b=>b.approvalStatus==='awaiting_approval');
  const todayFortaleza = new Date().toLocaleDateString('en-CA',{timeZone:'America/Fortaleza'});
  const currentTimeFortaleza = new Date().toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',timeZone:'America/Fortaleza'});
  const visibleBookings = records.filter(booking=>{
    const upcoming=booking.date>todayFortaleza||(booking.date===todayFortaleza&&booking.time>=currentTimeFortaleza);
    const matchesView=bookingView==='all'||(bookingView==='upcoming'?(booking.approvalStatus==='approved'||!booking.approvalStatus)&&booking.status==='confirmed'&&upcoming:bookingView==='pending'?booking.approvalStatus==='awaiting_approval':bookingView==='completed'?booking.approvalStatus==='completed':bookingView==='rejected'?booking.approvalStatus==='rejected':bookingView==='expired'?booking.approvalStatus==='expired':bookingView==='cancelled'?booking.approvalStatus==='cancelled'||(!booking.approvalStatus&&booking.status==='cancelled'):(booking.approvalStatus==='approved'||!booking.approvalStatus)&&booking.status==='confirmed'&&!upcoming);
    const query=bookingQuery.trim().toLocaleLowerCase('pt-BR');
    const matchesQuery=!query||[booking.startup,booking.fullName,booking.email,booking.whatsapp,fmtDate(booking.date)].some(value=>value.toLocaleLowerCase('pt-BR').includes(query));
    return matchesView&&matchesQuery;
  }).sort((a,b)=>bookingView==='pending'?(a.createdAt.localeCompare(b.createdAt)):(a.date.localeCompare(b.date)||a.time.localeCompare(b.time)));
  const availabilityError = [...Object.values(effectiveAvailability),...Object.values(effectiveAvailabilityOverrides)].some(windows=>{
    const ranges=windows.map(window=>window.split('-').map(value=>{const [hour,minute]=value.split(':').map(Number);return hour*60+minute;}));
    if(ranges.some(([start,end])=>!Number.isFinite(start)||!Number.isFinite(end)||start>=end))return true;
    ranges.sort((a,b)=>a[0]-b[0]);
    return ranges.some((range,index)=>index>0&&range[0]<ranges[index-1][1]);
  });
  const [now, setNow] = useState(0);

  useEffect(() => {
    const update = () => setNow(Date.now());
    const initial = window.setTimeout(update, 0);
    const timer = window.setInterval(update, 60_000);
    return () => { window.clearTimeout(initial); window.clearInterval(timer); };
  }, []);
  useEffect(() => {
    let active = true;
    fetch('/api/booking-mode', { cache: 'no-store' }).then(r => r.json()).then(data => {
      if (active) setTestMode(data.testMode === true);
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  useEffect(() => { if (isAdmin) fetch('/api/admin/session').then(r=>r.json()).then(d=>setAdminAuth(Boolean(d.authenticated))).catch(()=>setAdminAuth(false)); }, [isAdmin]);
  useEffect(() => {
    if (!isAdmin || !adminAuth || demoMode) return;
    fetch('/api/admin/bookings').then(async r=>{const d=await r.json();if(!r.ok)throw new Error(d.error||'Não foi possível carregar os agendamentos.');return d;}).then(d=>{
      if (!Array.isArray(d.bookings)) return;
      setBookings(d.bookings.map((b: {id:string;start_at:string;end_at:string;created_at?:string;approval_expires_at?:string|null;approval_status?:Booking['approvalStatus'];decision_note?:string|null;full_name:string;startup_name:string;email:string;whatsapp:string;format:'online'|'presencial';priority_1:string;priority_2:string;challenge?:string;status:'pending'|'confirmed'|'cancelled'})=>({id:b.id,date:new Date(b.start_at).toLocaleDateString('en-CA',{timeZone:'America/Fortaleza'}),time:new Date(b.start_at).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',timeZone:'America/Fortaleza'}),fullName:b.full_name,startup:b.startup_name,email:b.email,whatsapp:b.whatsapp,format:b.format,priority1:b.priority_1,priority2:b.priority_2,challenge:b.challenge||'',status:b.status,approvalStatus:b.approval_status,approvalExpiresAt:b.approval_expires_at||undefined,decisionNote:b.decision_note||null,createdAt:b.created_at||'',demo:false})));
    }).catch(e=>setBookingsLoadError(e instanceof Error?e.message:'Não foi possível carregar os agendamentos.')).finally(()=>setBookingsLoaded(true));
  }, [isAdmin, adminAuth, demoMode]);
  useEffect(() => {
    if(!isAdmin||!adminAuth)return;
    if(demoMode)return;
    fetch('/api/admin/settings').then(async r=>{const d=await r.json();if(!r.ok)throw new Error(d.error||'Não foi possível carregar as configurações.');return d;}).then(d=>{if(d.availability){setAvailability(d.availability);setAvailabilityOverrides(d.availability_overrides||{});setBuffer(Number.isInteger(d.session_buffer_minutes)?d.session_buffer_minutes:30);setBlockedDates(d.blocked_dates||[]);}}).catch(e=>{const message=e instanceof Error?e.message:'Não foi possível carregar as configurações.';setSettingsLoadError(message);setSettingsMessage(message);}).finally(()=>setSettingsLoaded(true));
  },[isAdmin,adminAuth,demoMode]);
  useEffect(() => {
    if(!isAdmin||!adminAuth)return;
    fetch('/api/google/status',{cache:'no-store'}).then(r=>r.json()).then(d=>setGoogleConnection({configured:Boolean(d.configured),connected:Boolean(d.connected),state:typeof d.state==='string'?d.state:undefined,error:typeof d.error==='string'?d.error:undefined,email:typeof d.email==='string'?d.email:null})).catch(()=>setGoogleConnection({configured:false,connected:false,error:'Não foi possível consultar a conexão com o Google.'}));
  },[isAdmin,adminAuth]);
  useEffect(()=>{if(!isAdmin||!adminAuth)return;fetch('/api/admin/notification-email').then(r=>r.json()).then(data=>{if(typeof data.email==='string')setMentorEmail(data.email);}).catch(()=>{});},[isAdmin,adminAuth]);
  useEffect(()=>{if(!isAdmin)return;const result=new URLSearchParams(window.location.search).get('calendar');if(result==='reservations')setNotificationMessage('Trate as reservas pendentes e futuras antes de trocar a conta Google.');if(result==='error')setNotificationMessage('Não foi possível alterar a conta Google com segurança. Tente novamente.');},[isAdmin]);
  const renderTurnstile = () => { if(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY&&turnstileRef.current&&window.turnstile)window.turnstile.render(turnstileRef.current,{sitekey:process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY,callback:setTurnstileToken,'expired-callback':()=>setTurnstileToken('')}); };
  const demoSlotsForDate = useCallback((candidate: string) => {
    if(!now||!Number.isInteger(effectiveBuffer)||effectiveBuffer<0||effectiveBuffer>180||effectiveBlockedDates.includes(candidate)) return [];
    const weekdayNames=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
    const weekday=String(weekdayNames.indexOf(new Date(`${candidate}T12:00:00-03:00`).toLocaleDateString('en-US',{weekday:'short',timeZone:'America/Fortaleza'})));
    const windows=effectiveAvailabilityOverrides[candidate]??effectiveAvailability[weekday]??[]; const output:string[]=[];
    if(!Array.isArray(windows))return output;
    for(const window of windows){if(typeof window!=='string')continue;const [from,to,extra]=window.split('-');if(extra||!isValidClockTime(from||'')||!isValidClockTime(to||'')||from>=to)continue;const [fh,fm]=from.split(':').map(Number);const [th,tm]=to.split(':').map(Number);for(let mins=fh*60+fm;mins+60<=th*60+tm;mins+=60+effectiveBuffer){const slot=`${String(Math.floor(mins/60)).padStart(2,'0')}:${String(mins%60).padStart(2,'0')}`;if(new Date(`${candidate}T${slot}:00-03:00`).getTime()>now)output.push(slot);}}
    return output;
  },[now,effectiveAvailability,effectiveAvailabilityOverrides,effectiveBuffer,effectiveBlockedDates]);
  const publicDays = useMemo<AvailableDays>(() => {
    if (!demoMode) return Object.fromEntries(Object.entries(monthlyAvailability.days).map(([day, available]) => [day,
      available.filter(slot => new Date(`${day}T${slot}:00-03:00`).getTime() > now),
    ]));
    return Object.fromEntries((datesInMonth(monthKey) || []).map(day => [day, demoSlotsForDate(day).filter(slot => {
      const start = new Date(`${day}T${slot}:00-03:00`).getTime();
      return !records.some(booking => {
        if (booking.status !== 'confirmed' && booking.status !== 'pending') return false;
        const bookedStart = new Date(`${booking.date}T${booking.time}:00-03:00`).getTime();
        return bookedStart < start + 60 * 60_000 && bookedStart + 60 * 60_000 > start;
      });
    })]));
  }, [demoMode, monthlyAvailability.days, now, monthKey, demoSlotsForDate, records]);
  const slots = publicDays[date] || [];
  const calendarLoading = !now || (!demoMode && monthlyAvailability.loading);
  const calendarError = demoMode ? '' : monthlyAvailability.error;
  const selectedTimeAvailable = !calendarLoading && !calendarError && slots.includes(time);
  const navigateMonth = (offset: number) => {
    setMonth(new Date(month.getFullYear(), month.getMonth() + offset, 1));
    setDate(''); setTime(''); setError('');
    monthlyAvailability.refresh();
  };
  const resetBooking = () => {
    setStep(1);
    submissionIdentity.current = null;
    setMonth(fortalezaMonth(Date.now()));
    setDate('');
    monthlyAvailability.refresh();
    setTime('');
    setFormat('online');
    setPriority1('');
    setPriority2('');
    setChallenge('');
    setFullName('');
    setStartup('');
    setEmail('');
    setWhatsapp('');
    setFieldErrors({});setTouchedFields({});setEmailSuggestion(null);
    setPrivacy(false);
    setTurnstileToken('');
    setConfirmationMessage('');
    setConfirmationEmailMessage('');
    setError('');
    setNow(Date.now());
    window.scrollTo({ top: 0, behavior: 'instant' });
  };
  const updateBookings = (next: Booking[]) => { setBookings(next); if(demoMode){localStorage.setItem('mentoria-demo-bookings-v1',JSON.stringify(next));window.dispatchEvent(new Event(DEMO_BOOKINGS_EVENT));} };
  const selectAxis = (axisId: string) => {
    if (priority1 === axisId) {
      if (priority2) { setPriority1(priority2); setPriority2(axisId); }
      else setPriority1('');
      return;
    }
    if (priority2 === axisId) { setPriority1(axisId); setPriority2(priority1); return; }
    if (!priority1) { setPriority1(axisId); return; }
    setPriority2(axisId);
  };
  const selectDate = (candidate: string) => {
    if (!calendarLoading && !calendarError && publicDays[candidate]?.length) {
      setDate(candidate); setTime(''); setError('');
    }
  };
  const validateContactField = (field: string, value: string) => {
    const result = field === 'fullName' ? fullNameSchema.safeParse(value)
      : field === 'startup' ? startupNameSchema.safeParse(value)
        : field === 'email' ? emailSchema.safeParse(value)
          : field === 'whatsapp' ? brazilianMobileSchema.safeParse(value) : null;
    const error = result && !result.success ? result.error.issues[0]?.message || 'Confira este campo.' : '';
    setFieldErrors(current => ({ ...current, [field]: error }));
    if (field === 'email') setEmailSuggestion(result?.success ? suggestEmailCorrection(value) : null);
    return !error;
  };
  const handlePhoneChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const element = event.currentTarget;
    const cursor = element.selectionStart ?? element.value.length;
    const rawDigits = element.value.replace(/\D/g, '');
    const explicitPrefix = /^\s*(?:\+55|0055)/.test(element.value);
    const prefixLength = rawDigits.startsWith('0055') && (explicitPrefix || rawDigits.length > 11) ? 4 : rawDigits.startsWith('55') && (explicitPrefix || rawDigits.length > 11) ? 2 : 0;
    const digitsBeforeCursor = Math.max(0, element.value.slice(0, cursor).replace(/\D/g, '').length - prefixLength);
    const formatted = formatBrazilianMobile(element.value);
    setWhatsapp(formatted);
    if (touchedFields.whatsapp) validateContactField('whatsapp', formatted);
    window.requestAnimationFrame(() => {
      const position = caretPositionForDigitCount(formatted, digitsBeforeCursor);
      element.setSelectionRange(position, position);
    });
  };
  const submit = async () => {
    if (submissionLock.current) return;
    const fields = { fullName, startup, email, whatsapp };
    setTouchedFields({ fullName: true, startup: true, email: true, whatsapp: true });
    const invalid = Object.entries(fields).filter(([field, value]) => !validateContactField(field, value));
    if (invalid.length) {
      window.setTimeout(() => document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(), 0);
      setError('Revise os campos destacados antes de enviar.');
      return;
    }
    setError('');
    if (!privacy) return setError('Leia e aceite o aviso de privacidade para continuar.');
    if (!selectedTimeAvailable) { setError('Consulte novamente os horários disponíveis e selecione um horário livre.'); setStep(1); monthlyAvailability.refresh(); return; }
    const normalizedPhone = normalizeBrazilianMobile(whatsapp);
    if (!normalizedPhone) return;
    const input: BookingInput = { date, time, format, priority1, priority2, challenge: challenge.trim(), fullName: fullName.trim().replace(/\s+/g, ' '), startup: startup.trim().replace(/\s+/g, ' '), email: email.trim().toLowerCase(), whatsapp: normalizedPhone };
    const payload = JSON.stringify(input);
    if (submissionIdentity.current?.payload !== payload) submissionIdentity.current = { payload, key: crypto.randomUUID() };
    submissionLock.current = true;
    setSubmissionPending(true);
    try {
      if (!demoMode) {
        const response = await fetch('/api/bookings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...input, idempotencyKey: submissionIdentity.current.key, privacy: true, turnstileToken }) });
        const result = await response.json();
        if (!response.ok) {
          if (response.status === 409) { monthlyAvailability.refresh(); setStep(1); setTime(''); }
          throw new Error(result.error || 'Não foi possível enviar agora.');
        }
        monthlyAvailability.refresh();
        const delivery = result.delivery as { participant?: boolean; mentor?: boolean } | undefined;
        setConfirmationMessage('Sua solicitação foi encaminhada ao mentor e está aguardando aprovação.');
        setConfirmationEmailMessage(delivery?.participant
          ? 'O Resend aceitou o e-mail de recebimento para envio; isso não confirma a entrega na caixa de entrada. Quando houver uma decisão, uma notificação também será solicitada por e-mail.'
          : 'Não foi possível confirmar a aceitação do e-mail de recebimento. Sua solicitação foi registrada; confira sua caixa de entrada mais tarde ou entre em contato com o mentor.');
        setStep(4); return;
      }
      validateBooking(input, records, demoSlotsForDate(date));
      const booking: Booking = { ...input, id: crypto.randomUUID(), status: 'pending', approvalStatus: 'awaiting_approval', createdAt: new Date().toISOString(), demo: true };
      updateBookings([...records, booking]);
      setConfirmationMessage('Solicitação enviada com sucesso! Sua solicitação foi encaminhada ao mentor e está aguardando aprovação. Você receberá uma notificação por e-mail assim que houver uma resposta.');
      setConfirmationEmailMessage('');
      setStep(4);
    } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível enviar a solicitação.'); }
    finally { submissionLock.current = false; setSubmissionPending(false); }
  };
  const openDecision = (booking: Booking, action: 'approve' | 'reject') => { setDecisionTarget(booking); setDecisionAction(action); setDecisionReason(''); };
  const decideBooking = async () => {
    if (!decisionTarget || decisionLock.current) return;
    decisionLock.current = true;
    const target = decisionTarget;
    setActionPendingId(target.id); setError(''); setNotificationMessage('');
    try {
      if (demoMode) {
        const next = records.map(booking => booking.id !== target.id ? booking : decisionAction === 'approve'
          ? { ...booking, status: 'confirmed' as const, approvalStatus: 'approved' as const }
          : { ...booking, status: 'cancelled' as const, approvalStatus: 'rejected' as const, decisionNote: decisionReason.trim() || null });
        updateBookings(next);
      } else {
        const response = await fetch('/api/admin/bookings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: target.id, action: decisionAction, reason: decisionReason.trim() }) });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Não foi possível registrar a decisão.');
        setBookings(current => current.map(booking => booking.id !== target.id ? booking : decisionAction === 'approve'
          ? { ...booking, status: 'confirmed', approvalStatus: 'approved' }
          : { ...booking, status: 'cancelled', approvalStatus: 'rejected', decisionNote: decisionReason.trim() || null }));
        setNotificationMessage(data.warning || (data.emailAccepted ? 'Decisão registrada. O Resend aceitou os e-mails para envio; isso não confirma a entrega na caixa de entrada.' : 'Decisão registrada, mas o Resend não aceitou todos os e-mails.'));
      }
      setDecisionTarget(null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível registrar a decisão.'); }
    finally { decisionLock.current = false; setActionPendingId(''); }
  };

  const cancel = async (id: string) => {
    const booking=records.find(item=>item.id===id);if(!booking)return;
    if(!window.confirm(`Cancelar a mentoria de ${booking.startup} em ${fmtDate(booking.date)} às ${booking.time}?`))return;
    setActionPendingId(id);setError('');setNotificationMessage('');
    try {
      if (!demoMode) { const response = await fetch('/api/admin/bookings',{method:'DELETE',headers:{'content-type':'application/json'},body:JSON.stringify({id})});const data=await response.json();if(!response.ok)throw new Error(data.error||'Falha ao cancelar.');setNotificationMessage(typeof data.warning==='string'?data.warning:data.emailAccepted?'Cancelamento concluído. O Resend aceitou os e-mails para envio; isso não confirma a entrega na caixa de entrada.':'');setBookings(current=>current.map(b=>b.id===id?{...b,status:'cancelled'}:b));return; }
      updateBookings(records.map(b => b.id === id ? { ...b, status: 'cancelled' } : b));
    } catch(e) { setError(e instanceof Error?e.message:'Falha ao cancelar.'); }
    finally { setActionPendingId(''); }
  };
  const startReschedule = (booking: Booking) => {setRescheduleTarget(booking);setRescheduleDate(booking.date);setRescheduleTime(booking.time);setRescheduleError('');};
  const demoRescheduleSlots = useMemo(() => {
    if(!demoMode||!rescheduleTarget||!rescheduleDate)return [];
    const available=demoSlotsForDate(rescheduleDate).filter(slot=>!records.some(item=>item.id!==rescheduleTarget.id&&item.status==='confirmed'&&item.date===rescheduleDate&&item.time===slot));
    if(rescheduleDate===rescheduleTarget.date&&!available.includes(rescheduleTarget.time))available.push(rescheduleTarget.time);
    return available.sort();
  },[demoMode,rescheduleTarget,rescheduleDate,demoSlotsForDate,records]);
  const rescheduleSlotsLoading = !demoMode && Boolean(rescheduleTarget && rescheduleDate) && rescheduleSlotsDate !== rescheduleDate;
  useEffect(() => {
    if(!rescheduleTarget||!rescheduleDate||demoMode)return;
    let active=true;
    fetch(`/api/availability?date=${rescheduleDate}`).then(async r=>{const d=await r.json();if(!r.ok)throw new Error(d.error||'Falha ao consultar disponibilidade.');return d;}).then(d=>{if(!active)return;const available=Array.isArray(d.slots)?d.slots:[];if(rescheduleDate===rescheduleTarget.date&&!available.includes(rescheduleTarget.time))available.push(rescheduleTarget.time);setRescheduleSlots(available.sort());setRescheduleSlotsDate(rescheduleDate);}).catch(e=>{if(active){setRescheduleError(e instanceof Error?e.message:'Não foi possível carregar os horários desta data.');setRescheduleSlotsDate(rescheduleDate);}});
    return()=>{active=false;};
  },[rescheduleTarget,rescheduleDate,demoMode]);
  const reschedule = async () => {
    if(!rescheduleTarget||!rescheduleDate||!rescheduleTime)return;
    setReschedulePending(true);setRescheduleError('');setNotificationMessage('');
    try {
      if(!demoMode){const response=await fetch('/api/admin/bookings',{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({id:rescheduleTarget.id,date:rescheduleDate,time:rescheduleTime})});const data=await response.json();if(!response.ok)throw new Error(data.error||'Falha ao reagendar.');setNotificationMessage(typeof data.warning==='string'?data.warning:data.emailAccepted?'Reagendamento concluído. O Resend aceitou os e-mails para envio; isso não confirma a entrega na caixa de entrada.':'');}
      updateBookings(records.map(b=>b.id===rescheduleTarget.id?{...b,date:rescheduleDate,time:rescheduleTime}:b));setRescheduleTarget(null);
    } catch(e) { setRescheduleError(e instanceof Error?e.message:'Falha ao reagendar.'); }
    finally { setReschedulePending(false); }
  };
  const saveSettings = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setSettingsMessage('');if(availabilityError){setSettingsMessage('Revise os intervalos: o início precisa vir antes do fim e os horários do mesmo dia não podem se sobrepor.');return;}setSettingsPending(true);
    try {
      const schedule=Object.fromEntries(Object.entries(effectiveAvailability).filter(([,windows])=>windows.length>0));
      const response=await fetch('/api/admin/settings',{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({availability:schedule,availability_overrides:effectiveAvailabilityOverrides,session_buffer_minutes:effectiveBuffer,blocked_dates:effectiveBlockedDates})});
      const data=await response.json();if(!response.ok)throw new Error(data.error||'Não foi possível salvar.');
      if(demoMode)saveDemoSettings({availability:schedule,availabilityOverrides:effectiveAvailabilityOverrides,buffer:effectiveBuffer,blockedDates:effectiveBlockedDates});
      setAvailability(schedule);setSettingsMessage(demoMode?'Horários salvos neste navegador.':'Horários salvos.');
    } catch(e) { setSettingsMessage(`Não foi possível salvar: ${e instanceof Error?e.message:'erro desconhecido.'}`); }
    finally { setSettingsPending(false); }
  };
  const updateAvailabilityOverrides = (next:Record<string,string[]>) => {
    setSettingsMessage('');
    setAvailabilityOverrides(next);
    if(demoMode)saveDemoSettings({availability:effectiveAvailability,availabilityOverrides:next,buffer:effectiveBuffer,blockedDates:effectiveBlockedDates});
  };
  const getDateWindows = (selectedDate:string) => effectiveAvailabilityOverrides[selectedDate]??effectiveAvailability[weekdayKeyForDate(selectedDate)]??[];
  const updateDayWindow = (selectedDate:string,index:number,part:0|1,value:string) => {
    const windows=[...getDateWindows(selectedDate)];
    const range=(windows[index]||'09:00-17:00').split('-');
    range[part]=value;
    windows[index]=`${range[0]||'09:00'}-${range[1]||'17:00'}`;
    updateAvailabilityOverrides({...effectiveAvailabilityOverrides,[selectedDate]:windows});
  };
  const removeDayWindow = (selectedDate:string,index:number) => updateAvailabilityOverrides({...effectiveAvailabilityOverrides,[selectedDate]:getDateWindows(selectedDate).filter((_,i)=>i!==index)});
  const addDayWindow = (selectedDate:string) => {
    const windows=getDateWindows(selectedDate);
    if(windows.length>=4)return;
    updateAvailabilityOverrides({...effectiveAvailabilityOverrides,[selectedDate]:[...windows,'09:00-12:00']});
  };
  const hoursDayLabel = hoursDate ? fmtDate(hoursDate).replace(/^./,letter=>letter.toLocaleUpperCase('pt-BR')) : '';
  const hoursWindows = hoursDate ? getDateWindows(hoursDate) : [];
  const hoursCalendarDays = new Date(month.getFullYear(),month.getMonth()+1,0).getDate();
  const hoursCalendarOffset = new Date(month.getFullYear(),month.getMonth(),1).getDay();
  const changeBuffer=(value:number)=>{setSettingsMessage('');setBuffer(value);if(demoMode)saveDemoSettings({availability:effectiveAvailability,availabilityOverrides:effectiveAvailabilityOverrides,buffer:value,blockedDates:effectiveBlockedDates});};
  const changeBlockedDates=(dates:string[])=>{setSettingsMessage('');setBlockedDates(dates);if(demoMode)saveDemoSettings({availability:effectiveAvailability,availabilityOverrides:effectiveAvailabilityOverrides,buffer:effectiveBuffer,blockedDates:dates});};
  const login = async (event: React.FormEvent<HTMLFormElement>) => { event.preventDefault(); setAdminError('');setAdminLoginPending(true);try{const response = await fetch('/api/admin/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password:adminPassword})});const data=await response.json();if(!response.ok)throw new Error(data.error||'Não foi possível entrar.');setAdminAuth(true);setAdminPassword('');}catch(e){setAdminError(e instanceof Error?e.message:'Não foi possível entrar.');}finally{setAdminLoginPending(false);} };
  const connectGoogle = (action:'connect'|'switch'|'reconnect'='connect') => { const link=document.createElement('a');link.href=`/api/google/start?action=${action}`;document.body.appendChild(link);link.click();link.remove(); };
  const disconnectGoogle = async () => {
    if (!window.confirm('Desconectar esta conta do Google Calendar? Reservas futuras ou pendentes impedem a operação. Eventos e reservas existentes não serão excluídos.')) return;
    setGoogleActionPending(true);
    try {
      const response=await fetch('/api/google/disconnect',{method:'POST'});const data=await response.json();
      if(!response.ok)throw new Error(data.error||'Não foi possível desconectar a agenda.');
      setGoogleConnection(current=>current?{...current,connected:false,state:'disconnected',email:null,error:typeof data.warning==='string'?data.warning:undefined}:current);
    } catch(e) { setGoogleConnection(current=>current?{...current,error:e instanceof Error?e.message:'Falha ao desconectar a agenda.'}:current); }
    finally {setGoogleActionPending(false);}
  };
  const saveMentorEmail = async (event:React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();setMentorEmailPending(true);setMentorEmailMessage('');
    try {const response=await fetch('/api/admin/notification-email',{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({email:mentorEmail})});const data=await response.json();if(!response.ok)throw new Error(data.error||'Não foi possível salvar.');setMentorEmailMessage(data.saved?'E-mail de notificações salvo.':'Demonstração: alteração não gravada no servidor.');}
    catch(e){setMentorEmailMessage(e instanceof Error?e.message:'Não foi possível salvar o e-mail.');}finally{setMentorEmailPending(false);}
  };
  const authorizeBookingTest = async () => {
    setTestAuthorizationPending(true);
    setTestAuthorizationError('');
    try {
      const response = await fetch('/api/admin/booking-test', { method: 'POST' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Não foi possível autorizar o teste.');
      router.push('/');
    } catch (error) {
      setTestAuthorizationError(error instanceof Error ? error.message : 'Não foi possível autorizar o teste.');
    } finally {
      setTestAuthorizationPending(false);
    }
  };

  if (isAdmin && adminAuth === null) return <main className="min-h-screen"><div className="admin-loading session-loading" role="status">Verificando acesso ao painel…</div></main>;
  if (isAdmin && !adminAuth) return <main className="min-h-screen"><header className="topbar"><Link className="wordmark" href="/">METRO <span>MENTORIA</span></Link></header><div className="demo-banner"><span className="demo-dot"/> Área administrativa protegida</div><section className="login-wrap"><Link href="/" className="back-link"><Icon name="back"/> Voltar ao agendamento</Link><p className="overline">ACESSO DO MENTOR</p><h1>Entre para gerenciar.</h1><p className="intro">A área administrativa é restrita a Humberto.</p><form onSubmit={login} className="login-form"><label className="field-label">Senha de administração<input autoComplete="current-password" type="password" value={adminPassword} onChange={e=>setAdminPassword(e.target.value)} required/></label>{adminError&&<p className="form-error" role="alert">{adminError}</p>}<FlowButton variant="brand" type="submit" text={adminLoginPending?'Entrando…':'Entrar'} disabled={adminLoginPending} /></form></section></main>;
  return <main className="min-h-screen">
    {!isAdmin && <div className="demo-banner booking-demo-banner"><span className="demo-dot" />{environmentNotice}</div>}
    {isAdmin && <><header className="topbar"><Link className="wordmark" href="/">METRO <span>MENTORIA</span></Link><nav><Link href="/">Ver agendamento <Icon name="arrow" /></Link></nav></header><div className="demo-banner"><span className="demo-dot" />{environmentNotice}</div></>}
    {isAdmin ? <section className="admin-wrap">
      <div className="admin-heading">
        <div><p className="overline">PAINEL DO MENTOR</p><h1>Agendamentos</h1><p className="intro">Gerencie as sessões da mentoria.</p></div>
        <div className="admin-actions">
          <div className="google-connection" aria-label="Conexão com Google Calendar">
            <span role="status">{googleConnection?.error || (googleConnection?.connected ? `Conectado · ${googleConnection.email || 'conta Google'}` : googleConnection?.state==='reauthorization_required' ? 'Autorização expirada. Reconecte a conta.' : googleConnection?.state==='verification_failed' ? 'Não foi possível validar a conexão.' : googleConnection?.configured ? 'Google Calendar desconectado.' : 'Integração Google não configurada no servidor.')}</span>
            {googleConnection?.connected ? <><FlowButton variant="outline" text="Trocar conta Google" disabled={googleActionPending} onClick={()=>connectGoogle('switch')} /><FlowButton variant="outline" text={googleActionPending?'Desconectando…':'Desconectar'} disabled={googleActionPending} onClick={disconnectGoogle} /></> : <FlowButton variant="outline" text={googleConnection?.state==='reauthorization_required'?'Reconectar Google Agenda':'Conectar Google Agenda'} disabled={!googleConnection?.configured||googleActionPending} onClick={()=>connectGoogle(googleConnection?.state==='reauthorization_required'?'reconnect':'connect')} />}
          </div>
          <FlowButton variant="outline" text="Sair" onClick={async()=>{try{await fetch('/api/admin/logout',{method:'POST'});}finally{setAdminAuth(false);}}} />
          {testMode && !demoMode && <FlowButton variant="outline" text={testAuthorizationPending ? 'Autorizando…' : 'Autorizar teste por 15 min'} disabled={testAuthorizationPending} onClick={authorizeBookingTest} />}
        </div>
      </div>
      {testAuthorizationError && <p className="form-error" role="alert">{testAuthorizationError}</p>}
      {notificationMessage && <p className="admin-hours-message" role="status">{notificationMessage}</p>}
      <div className={`admin-state ${demoMode?'is-demo':'is-live'}`} role="status"><span className="status-dot" />{demoMode?'Demonstração: reservas e configurações ficam salvas somente neste navegador.':'Produção · agenda em America/Fortaleza'}</div>
      <form className="mentor-email-settings" onSubmit={saveMentorEmail}><label className="field-label" htmlFor="mentor-notification-email">E-mail para notificações do mentor<input id="mentor-notification-email" type="email" maxLength={254} value={mentorEmail} onChange={event=>setMentorEmail(event.target.value)} placeholder="mentor@exemplo.com" /></label><FlowButton variant="outline" type="submit" text={mentorEmailPending?'Salvando…':'Salvar e-mail'} disabled={mentorEmailPending} />{mentorEmailMessage&&<span role="status">{mentorEmailMessage}</span>}</form>
      <div className="admin-toolbar"><h2>{bookingView === 'pending' ? `${pendingRequests.length} solicitações aguardando aprovação` : `${visibleBookings.length} ${bookingView==='upcoming'?'próximas mentorias':bookingView==='completed'?'mentorias concluídas':bookingView==='rejected'?'solicitações recusadas':bookingView==='cancelled'?'mentorias canceladas':bookingView==='expired'?'solicitações expiradas':'registros encontrados'}`}</h2></div>
      <div className="booking-filters">
        <label className="booking-search">Buscar solicitações e mentorias<input type="search" value={bookingQuery} onChange={e=>setBookingQuery(e.target.value)} placeholder="Startup, nome ou e-mail" /></label>
        <label className="booking-period">Status<select value={bookingView} onChange={e=>setBookingView(e.target.value as typeof bookingView)}><option value="pending">Aguardando aprovação ({pendingRequests.length})</option><option value="upcoming">Próximas mentorias</option><option value="all">Todas</option><option value="completed">Concluídas</option><option value="rejected">Recusadas</option><option value="cancelled">Canceladas</option><option value="expired">Expiradas</option></select></label>
      </div>
      {error&&<p className="form-error" role="alert">{error}</p>}
      {bookingsLoading ? <div className="admin-loading" role="status">Carregando agendamentos…</div> : bookingsLoadError ? <div className="admin-loading is-error" role="alert"><p>{bookingsLoadError}</p><FlowButton variant="outline" text="Tentar novamente" onClick={()=>window.location.reload()}/></div> : visibleBookings.length===0 ? <div className="empty-state"><p>{bookingView==='pending'?'Nenhuma solicitação aguardando aprovação':records.length===0?'Nenhuma mentoria ou solicitação':'Nenhum registro neste filtro'}</p><span>{demoMode?'As solicitações de demonstração aparecem somente neste navegador.':'Quando houver registros correspondentes, eles aparecerão aqui.'}</span></div> : <div className="booking-list">{visibleBookings.map(b=>{
        const waiting = b.approvalStatus === 'awaiting_approval';
        const expanded = expandedBookingId === b.id;
        const statusLabel = waiting ? 'Aguardando aprovação' : b.approvalStatus === 'rejected' ? 'Recusada' : b.approvalStatus === 'expired' ? 'Expirada' : b.approvalStatus === 'completed' ? 'Concluída' : b.approvalStatus === 'cancelled' || b.status === 'cancelled' ? 'Cancelada' : 'Confirmada';
        return <article className={`admin-booking ${waiting?'is-awaiting-approval':''}`} key={b.id}>
          <div className="booking-date"><strong>{new Date(`${b.date}T12:00:00-03:00`).getDate()}</strong><span>{new Date(`${b.date}T12:00:00-03:00`).toLocaleDateString('pt-BR',{month:'short',timeZone:'America/Fortaleza'})}</span></div>
          <div className="booking-info"><h3>{b.startup}</h3><p>{b.fullName} · {b.email}</p><p>{fmtDate(b.date)} às {b.time} · {b.format==='online'?'Online':'Presencial'}</p><span className={`booking-status ${waiting?'is-pending':statusLabel==='Confirmada'?'is-confirmed':statusLabel==='Recusada'?'is-rejected':'is-neutral'}`}>{statusLabel}</span>
            {expanded&&<div className="booking-request-details"><p><strong>WhatsApp:</strong> {b.whatsapp}</p><p><strong>Eixos:</strong> {AXES.find(a=>a.id===b.priority1)?.title} / {AXES.find(a=>a.id===b.priority2)?.title}</p><p><strong>Desafio:</strong> {b.challenge||'Não informado'}</p><p><strong>Enviada:</strong> {b.createdAt?new Date(b.createdAt).toLocaleString('pt-BR',{timeZone:'America/Fortaleza'}):'Demonstração local'}</p>{b.approvalExpiresAt&&waiting&&<p><strong>Prazo para resposta:</strong> {new Date(b.approvalExpiresAt).toLocaleString('pt-BR',{timeZone:'America/Fortaleza'})}</p>}{b.decisionNote&&<p><strong>Motivo da recusa:</strong> {b.decisionNote}</p>}</div>}
          </div>
          <div className="booking-actions">{waiting?<><FlowButton variant="outline" text={expanded?'Ocultar detalhes':'Visualizar detalhes'} aria-expanded={expanded} onClick={()=>setExpandedBookingId(expanded?null:b.id)} /><FlowButton variant="brand" text="Aceitar mentoria" disabled={actionPendingId===b.id} onClick={()=>openDecision(b,'approve')} /><FlowButton className="destructive-action" variant="outline" text="Recusar mentoria" disabled={actionPendingId===b.id} onClick={()=>openDecision(b,'reject')} /></>:b.status==='confirmed'?<><FlowButton variant="outline" text="Reagendar" disabled={actionPendingId===b.id} onClick={()=>startReschedule(b)} /><FlowButton className="destructive-action" variant="outline" text="Cancelar" disabled={actionPendingId===b.id} onClick={()=>cancel(b.id)} /></>:<FlowButton variant="outline" text={expanded?'Ocultar detalhes':'Visualizar detalhes'} aria-expanded={expanded} onClick={()=>setExpandedBookingId(expanded?null:b.id)} />}</div>
        </article>;
      })}</div>}
      <section className="admin-settings"><h2>Disponibilidade</h2><p>Fuso horário America/Fortaleza · sessões de 60 minutos.</p>
        {settingsLoading||!settingsReady ? <div className="admin-loading" role="status">Carregando disponibilidade…</div> : settingsLoadError ? <div className="admin-loading is-error" role="alert"><p>{settingsLoadError}</p><FlowButton variant="outline" text="Tentar novamente" onClick={()=>window.location.reload()}/></div> : <form className="settings-form" onSubmit={saveSettings}>
          <div className="admin-hours-layout">
            <section className="admin-hours-calendar" aria-label="Calendário de disponibilidade">
              <div className="admin-hours-calendar-head"><h3>{month.toLocaleDateString('pt-BR',{month:'long',year:'numeric'})}</h3><div><button type="button" aria-label="Mês anterior" disabled={settingsPending} onClick={()=>setMonth(new Date(month.getFullYear(),month.getMonth()-1,1))}>‹</button><button type="button" aria-label="Próximo mês" disabled={settingsPending} onClick={()=>setMonth(new Date(month.getFullYear(),month.getMonth()+1,1))}>›</button></div></div>
              <div className="admin-hours-calendar-grid">
                {weekdays.map((day,index)=><span className="admin-hours-weekday" key={`${day}-${index}`}>{day}</span>)}
                {Array.from({length:hoursCalendarOffset},(_,index)=><span aria-hidden="true" key={`hours-blank-${index}`} />)}
                {Array.from({length:hoursCalendarDays},(_,index)=>{const day=index+1;const candidate=`${month.getFullYear()}-${String(month.getMonth()+1).padStart(2,'0')}-${String(day).padStart(2,'0')}`;const hasAvailability=(effectiveAvailabilityOverrides[candidate]??effectiveAvailability[weekdayKeyForDate(candidate)]??[]).length>0;return <button type="button" key={candidate} aria-pressed={hoursDate===candidate} aria-label={`${day} de ${month.toLocaleDateString('pt-BR',{month:'long'})}${hasAvailability?', possui horários cadastrados':''}`} className={`admin-hours-day ${hoursDate===candidate?'selected':''} ${hasAvailability?'has-availability':''}`} disabled={settingsPending} onClick={()=>setHoursDate(candidate)}><span>{day}</span>{hasAvailability&&<span className="admin-hours-day-indicator" aria-hidden="true"/>}</button>;})}
              </div>
              <p className="admin-hours-timezone">America/Fortaleza · sessões de 60 minutos</p>
            </section>
            <section className="admin-hours-editor" aria-live="polite">
              {hoursDate ? <>
                <div className="admin-hours-editor-heading"><p>{hoursDayLabel}</p><h3>Horários de atendimento</h3></div>
                {hoursWindows.length ? <div className="admin-hours-intervals" aria-label={`Intervalos de ${hoursDayLabel}`}>
                  {hoursWindows.map((window,index)=>{const [start,end]=window.split('-');const weekdayName=new Date(`${hoursDate}T12:00:00-03:00`).toLocaleDateString('pt-BR',{weekday:'long',timeZone:'America/Fortaleza'});return <div className="admin-hours-interval" key={`${hoursDate}-${index}`}>
                    <label><span>Início</span><input aria-label={`${weekdayName}, intervalo ${index+1}, início`} type="time" value={start} disabled={settingsPending} onChange={event=>updateDayWindow(hoursDate,index,0,event.target.value)}/></label>
                    <label><span>Fim</span><input aria-label={`${weekdayName}, intervalo ${index+1}, fim`} type="time" value={end} disabled={settingsPending} onChange={event=>updateDayWindow(hoursDate,index,1,event.target.value)}/></label>
                    <button type="button" className="remove-window" aria-label={`Remover intervalo de ${weekdayName}, das ${start} às ${end}`} disabled={settingsPending} onClick={()=>removeDayWindow(hoursDate,index)}><svg aria-hidden="true" viewBox="0 0 20 20" fill="none"><path d="M4.5 6h11M8 6V4.5h4V6m-6.5 0 .7 10h7.6l.7-10M8 9v4m4-4v4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg></button>
                  </div>;})}
                </div> : <p className="admin-hours-empty">Sem horários cadastrados</p>}
                <div className="admin-hours-actions"><button type="button" className="add-window" disabled={settingsPending||hoursWindows.length>=4} onClick={()=>addDayWindow(hoursDate)}>＋ Adicionar horário</button><FlowButton variant="brand" type="submit" text={settingsPending?'Salvando…':'Salvar horários'} disabled={settingsPending||settingsLoading||availabilityError}/></div>
                {hoursDate&&settingsMessage&&<p className={`admin-hours-message ${settingsMessage.includes('Não foi possível')||settingsMessage.includes('Revise')?'is-error':'is-success'}`} role="status">{settingsMessage}</p>}
              </> : <div className="admin-hours-empty-state"><p>Selecione uma data para ver e editar os horários</p></div>}
            </section>
          </div>
          <div className="settings-fields"><label className="field-label">Intervalo entre sessões<select disabled={settingsPending} value={effectiveBuffer} onChange={e=>changeBuffer(Number(e.target.value))}><option value={0}>Sem intervalo</option><option value={15}>15 minutos</option><option value={30}>30 minutos</option><option value={45}>45 minutos</option><option value={60}>60 minutos</option><option value={90}>90 minutos</option><option value={120}>120 minutos</option></select></label></div>
          <div className="blocked-control"><label className="field-label">Bloquear data<input disabled={settingsPending} type="date" min={todayFortaleza} value={blockedDateInput} onChange={e=>setBlockedDateInput(e.target.value)}/></label><FlowButton variant="outline" text="Adicionar bloqueio" disabled={settingsPending||!blockedDateInput||effectiveBlockedDates.includes(blockedDateInput)} onClick={()=>{if(blockedDateInput&&!effectiveBlockedDates.includes(blockedDateInput))changeBlockedDates([...effectiveBlockedDates,blockedDateInput]);setBlockedDateInput('')}} /></div>
          {effectiveBlockedDates.length>0&&<ul className="blocked-list">{[...effectiveBlockedDates].sort().map(d=><li key={d}>{fmtDate(d)} <button type="button" disabled={settingsPending} onClick={()=>changeBlockedDates(effectiveBlockedDates.filter(item=>item!==d))}>Remover</button></li>)}</ul>}
          {availabilityError&&<p className="settings-message is-error" role="alert">Há intervalos inválidos ou sobrepostos. Ajuste os horários antes de salvar.</p>}
          {!hoursDate&&settingsMessage&&<p className={`settings-message ${settingsMessage.includes('Não foi possível')||settingsMessage.includes('Revise')?'is-error':'is-success'}`} role="status">{settingsMessage}</p>}
          <FlowButton variant="brand" type="submit" text={settingsPending?'Salvando…':'Salvar disponibilidade'} disabled={settingsPending||settingsLoading||availabilityError}/>
        </form>}
      </section>
      {decisionTarget&&<div className="admin-modal-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget&&actionPendingId!==decisionTarget.id)setDecisionTarget(null);}}><AdminModal labelledBy="decision-title" busy={actionPendingId===decisionTarget.id} onClose={()=>setDecisionTarget(null)}><button type="button" className="modal-close" aria-label="Fechar" disabled={actionPendingId===decisionTarget.id} onClick={()=>setDecisionTarget(null)}>×</button><p className="overline">DECISÃO DA MENTORIA</p><h2 id="decision-title">{decisionAction==='approve'?'Aceitar mentoria?':'Recusar mentoria?'}</h2><p>{decisionAction==='approve'?'O sistema verificará novamente a agenda e só confirmará após criar o evento no Google Calendar.':'A solicitação será recusada e o horário será liberado.'}</p>{decisionAction==='reject'&&<><label className="field-label" htmlFor="decision-reason">Motivo opcional<input id="decision-reason" maxLength={1000} value={decisionReason} onChange={event=>setDecisionReason(event.target.value)} placeholder="Será enviado ao participante se informado" /></label><p>O motivo será incluído no e-mail de recusa enviado ao participante.</p></>}<div className="modal-actions"><FlowButton variant="outline" text="Voltar" disabled={actionPendingId===decisionTarget.id} onClick={()=>setDecisionTarget(null)} /><FlowButton variant={decisionAction==='approve'?'brand':'outline'} className={decisionAction==='reject'?'destructive-action':''} text={actionPendingId===decisionTarget.id?'Processando…':decisionAction==='approve'?'Confirmar aprovação':'Confirmar recusa'} disabled={actionPendingId===decisionTarget.id} onClick={decideBooking}/></div></AdminModal></div>}
      {rescheduleTarget&&<div className="admin-modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget&&!reschedulePending)setRescheduleTarget(null);}}><AdminModal labelledBy="reschedule-title" busy={reschedulePending} onClose={()=>setRescheduleTarget(null)}><button type="button" className="modal-close" aria-label="Fechar" disabled={reschedulePending} onClick={()=>setRescheduleTarget(null)}>×</button><p className="overline">ALTERAR AGENDAMENTO</p><h2 id="reschedule-title">{rescheduleTarget.startup}</h2><p>Escolha uma nova data e um horário disponível.</p><label className="field-label">Data<input disabled={reschedulePending} type="date" min={todayFortaleza} value={rescheduleDate} onChange={e=>{setRescheduleDate(e.target.value);setRescheduleTime('');setRescheduleError('');}}/></label><fieldset className="reschedule-slots"><legend>Horários disponíveis</legend>{demoMode?(demoRescheduleSlots.length?demoRescheduleSlots.map(slot=><button type="button" key={slot} aria-pressed={rescheduleTime===slot} className={rescheduleTime===slot?'selected':''} disabled={reschedulePending} onClick={()=>setRescheduleTime(slot)}>{slot}</button>):<p>{rescheduleDate?'Nenhum horário disponível nesta data.':'Escolha uma data.'}</p>):rescheduleSlotsLoading?<p role="status">Consultando horários…</p>:rescheduleSlots.length?rescheduleSlots.map(slot=><button type="button" key={slot} aria-pressed={rescheduleTime===slot} className={rescheduleTime===slot?'selected':''} disabled={reschedulePending} onClick={()=>setRescheduleTime(slot)}>{slot}</button>):<p>{rescheduleDate?'Nenhum horário disponível nesta data.':'Escolha uma data.'}</p>}</fieldset>{rescheduleError&&<p className="form-error" role="alert">{rescheduleError}</p>}<div className="modal-actions"><FlowButton variant="outline" text="Voltar" disabled={reschedulePending} onClick={()=>setRescheduleTarget(null)}/><FlowButton variant="brand" text={reschedulePending?'Salvando…':'Confirmar novo horário'} disabled={reschedulePending||(!demoMode&&rescheduleSlotsLoading)||!rescheduleTime} onClick={reschedule}/></div></AdminModal></div>}
    </section> : <section className="booking-wrap">
      <div className="page-intro"><div><p className="overline">PARTEC / UFC</p><h1>{step === 4 ? 'Solicitação enviada.' : 'Agende sua mentoria.'}</h1><p className="intro">Uma conversa estratégica com {MENTOR}.<br />Para startups e spin-offs incubadas no PARTEC/UFC.</p></div><div className="mentor-mark" aria-label="Sem fotografia disponível">HM</div></div>
      {step < 4 && <div className="steps">{['Data e horário', 'Eixos', 'Seus dados'].map((label,i)=><div className={`step ${step===i+1?'active':''} ${step>i+1?'done':''}`} key={label}><span>{step>i+1?'✓':i+1}</span>{label}</div>)}</div>}
      {step===1 && <div className="step-content">
        <div className="step-title"><h2>Quando podemos conversar?</h2><span className="duration"><span aria-hidden="true">◷</span> 60 min</span></div>
        <div className="schedule-grid">
          <BookingCalendar month={month} selectedDate={date} days={publicDays} now={now} loading={calendarLoading} error={calendarError}
            onMonthChange={navigateMonth} onSelectDate={selectDate} onRetry={monthlyAvailability.refresh} />
          <div className="slots-panel">
            <h3>{date?fmtDate(date):'Selecione uma data'}</h3>
            {date ? <><p className="availability-label">Horários disponíveis</p>{calendarLoading ? <p className="muted" role="status">Consultando horários…</p> : calendarError ? <p className="muted">A disponibilidade está temporariamente indisponível.</p> : slots.length ? <div className="slots">{slots.map(slot=><button className={`slot ${time===slot?'selected':''}`} key={slot} onClick={()=>setTime(slot)}>{slot}</button>)}</div> : <p className="muted">Não há horários livres nesta data.</p>}</> : <p className="muted initial-date-hint">Escolha um dia no calendário para ver os horários disponíveis.</p>}
            <div className="format-choice"><span>Formato</span><button className={format==='online'?'chosen':''} onClick={()=>setFormat('online')}><span className="radio-mark" aria-hidden="true"/>Online</button><button className={format==='presencial'?'chosen':''} onClick={()=>setFormat('presencial')}><span className="radio-mark" aria-hidden="true"/>Presencial</button></div>
            {error&&<p className="form-error" role="alert">{error}</p>}
            <FlowButton variant="brand" className="schedule-continue" text="Continuar" disabled={!date||!selectedTimeAvailable} onClick={()=>setStep(2)} />
          </div>
        </div>
      </div>}
      {step===2 && <div className="step-content axis-step" style={{borderTop: 0}}><div className="step-title"><div><h2>O que é mais importante agora?</h2></div></div><p className="section-hint">Escolha dois eixos para orientar a conversa. O primeiro será o principal; o segundo, complementar.</p><div className="axis-picker"><div className="axis-picker-heading"><span>Os cinco eixos da mentoria</span><span>{priority1&&priority2?'2 selecionados':priority1?'1 de 2 selecionado':'Selecione 2'}</span></div><div className="axis-cards">{AXES.map((axis,i)=>{const rank=priority1===axis.id?1:priority2===axis.id?2:0;const priorityLabel=rank===1?'Eixo principal':rank===2?'Eixo complementar':'Não selecionado';return <button type="button" key={axis.id} aria-pressed={rank>0} aria-label={`${axis.title}. ${priorityLabel}`} onClick={()=>selectAxis(axis.id)} className={`axis-card ${rank?'axis-card-selected':''} ${rank===1?'axis-card-primary':''}`}><span className="axis-card-number">0{i+1}</span><span className="axis-card-title">{axis.title}</span><span className="axis-card-rank">{rank?`0${rank}`:'＋'}</span><span className="axis-card-state">{rank===1?'Principal':rank===2?'Complementar':'Selecionar eixo'}</span></button>})}<label className="field-label challenge-field"><span className="field-label-heading"><span>Conte um pouco sobre seu principal desafio</span><span>Opcional</span></span><textarea ref={challengeRef} value={challenge} onChange={e=>setChallenge(e.target.value)} maxLength={500} placeholder="O que você gostaria de levar desta conversa?" rows={3}/></label></div><p className="axis-picker-note">Toque em um eixo selecionado para trocar sua prioridade.</p></div><div className="step-actions sticky-actions"><FlowButton variant="outline" text="Voltar" onClick={()=>setStep(1)} /><FlowButton variant="brand" text="Continuar" disabled={!priority1||!priority2} onClick={()=>setStep(3)} /></div></div>}
      {step===3 && <div className="step-content"><div className="step-title"><div><h2>Seus dados para solicitar.</h2></div></div><div className="confirm-layout"><div className="form-grid"><label className="field-label" htmlFor="booking-full-name">Nome completo <span className="required-label">Obrigatório</span><input id="booking-full-name" value={fullName} maxLength={120} onChange={event=>{setFullName(event.target.value);if(touchedFields.fullName)validateContactField('fullName',event.target.value);}} onBlur={event=>{setTouchedFields(current=>({...current,fullName:true}));validateContactField('fullName',event.target.value);}} aria-invalid={Boolean(fieldErrors.fullName)} aria-describedby={fieldErrors.fullName?'booking-full-name-error':undefined} autoComplete="name" required/>{fieldErrors.fullName&&<span id="booking-full-name-error" className="field-error" role="alert">{fieldErrors.fullName}</span>}</label><label className="field-label" htmlFor="booking-startup">Nome da startup <span className="required-label">Obrigatório</span><input id="booking-startup" value={startup} maxLength={120} onChange={event=>{setStartup(event.target.value);if(touchedFields.startup)validateContactField('startup',event.target.value);}} onBlur={event=>{setTouchedFields(current=>({...current,startup:true}));validateContactField('startup',event.target.value);}} aria-invalid={Boolean(fieldErrors.startup)} aria-describedby={fieldErrors.startup?'booking-startup-error':undefined} autoComplete="organization" required/>{fieldErrors.startup&&<span id="booking-startup-error" className="field-error" role="alert">{fieldErrors.startup}</span>}</label><label className="field-label" htmlFor="booking-email">E-mail <span className="required-label">Obrigatório</span><input id="booking-email" type="email" inputMode="email" value={email} maxLength={254} onChange={event=>{setEmail(event.target.value);if(touchedFields.email)validateContactField('email',event.target.value);}} onBlur={event=>{setTouchedFields(current=>({...current,email:true}));validateContactField('email',event.target.value);}} aria-invalid={Boolean(fieldErrors.email)} aria-describedby={fieldErrors.email?'booking-email-error':emailSuggestion?'booking-email-suggestion':undefined} autoComplete="email" required/>{fieldErrors.email&&<span id="booking-email-error" className="field-error" role="alert">{fieldErrors.email}</span>}{emailSuggestion&&!fieldErrors.email&&<span id="booking-email-suggestion" className="email-suggestion">Você quis dizer <button type="button" onClick={()=>{setEmail(emailSuggestion);setEmailSuggestion(null);setFieldErrors(current=>({...current,email:''}));}}>{emailSuggestion}</button>?</span>}</label><label className="field-label" htmlFor="booking-whatsapp">WhatsApp <span className="required-label">Obrigatório</span><input id="booking-whatsapp" type="tel" inputMode="tel" value={whatsapp} maxLength={24} onChange={handlePhoneChange} onBlur={event=>{setTouchedFields(current=>({...current,whatsapp:true}));validateContactField('whatsapp',event.target.value);}} aria-invalid={Boolean(fieldErrors.whatsapp)} aria-describedby={fieldErrors.whatsapp?'booking-whatsapp-error':'booking-whatsapp-hint'} autoComplete="tel-national" placeholder="(85) 99999-9999" required/><span id="booking-whatsapp-hint" className="field-hint">🇧🇷 +55 · Informe seu WhatsApp com DDD.</span>{fieldErrors.whatsapp&&<span id="booking-whatsapp-error" className="field-error" role="alert">{fieldErrors.whatsapp}</span>}</label><label className="privacy-check"><input type="checkbox" checked={privacy} onChange={e=>setPrivacy(e.target.checked)} required/><span>Li o <Link href="/privacidade" target="_blank" rel="noreferrer">aviso de privacidade</Link> e autorizo o tratamento dos dados necessários para analisar e organizar esta mentoria.</span></label>{process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY&&<div className="captcha-field"><Script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" strategy="afterInteractive" onReady={renderTurnstile}/><div ref={turnstileRef}/></div>}</div><aside className="summary summary-columns"><p className="overline">RESUMO</p><div className="summary-booking"><h3>{MENTOR}</h3><p>{fmtDate(date)} às {time}</p><p>{DURATION_MINUTES} minutos · {format==='online'?'Online':'Presencial'}</p><hr/><small>PRIORIDADE 1</small><p>{AXES.find(a=>a.id===priority1)?.title}</p><small>PRIORIDADE 2</small><p>{AXES.find(a=>a.id===priority2)?.title}</p></div><div className="summary-user"><small>SEUS DADOS</small><p><strong>Nome:</strong> {fullName || '—'}</p><p><strong>Startup:</strong> {startup || '—'}</p><p><strong>E-mail:</strong> {email || '—'}</p><p><strong>WhatsApp:</strong> {whatsapp || '—'}</p></div></aside></div>{error&&<p className="form-error" role="alert">{error}</p>}<div className="step-actions"><FlowButton variant="outline" text="Voltar" disabled={submissionPending} onClick={()=>setStep(2)} /><FlowButton variant="brand" text={submissionPending?'Enviando…':'Enviar solicitação'} aria-busy={submissionPending} disabled={submissionPending} onClick={submit} /></div><p className="privacy-note">Seus dados serão usados somente para organizar esta mentoria.</p></div>}
      {step===4 && <div className="step-content success"><div className="success-icon"><Icon name="check"/></div><h2>{demoMode?'Solicitação demonstrativa registrada.':'Solicitação enviada com sucesso!'}</h2><p>{demoMode?'Esta solicitação foi salva somente neste navegador e não foi encaminhada ao mentor.':confirmationMessage}</p>{confirmationEmailMessage&&<p role="status">{confirmationEmailMessage}</p>}<div className="summary success-summary"><h3>Resumo da solicitação</h3><p>{fmtDate(date)} às {time} · {DURATION_MINUTES} minutos</p><p>{format==='online'?'Online':'Presencial'}</p><hr/><small>PRIORIDADE 1</small><p>{AXES.find(a=>a.id===priority1)?.title}</p><small>PRIORIDADE 2</small><p>{AXES.find(a=>a.id===priority2)?.title}</p><p className="approval-pending-label">Aguardando aprovação do mentor</p></div><FlowButton variant="brand" text="Voltar ao início" onClick={resetBooking} /></div>}
      <footer className="site-footer"><span>PARTEC · UFC</span><span>Mentoria para startups e spin-offs incubadas</span><Link href="/privacidade">Privacidade</Link></footer>
    </section>}
  </main>;
}
