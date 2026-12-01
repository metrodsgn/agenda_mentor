alter table public.mentor_settings
  add column if not exists notification_email text;

create table if not exists public.google_calendar_account_guard (
  id integer primary key check (id = 1),
  locked_until timestamptz
);
insert into public.google_calendar_account_guard (id) values (1) on conflict (id) do nothing;
alter table public.google_calendar_account_guard enable row level security;
revoke all on table public.google_calendar_account_guard from public, anon, authenticated;

create or replace function public.begin_google_calendar_account_change(p_new_email text)
returns text language plpgsql security definer set search_path = public as $$
declare current_email text;
begin
  perform 1 from public.google_calendar_account_guard where id = 1 for update;
  if exists(select 1 from public.google_calendar_account_guard where id = 1 and locked_until > now()) then
    return 'locked';
  end if;
  select connected_email into current_email from public.google_oauth_tokens where id = 1;
  if (p_new_email is null or current_email is null or lower(current_email) <> lower(p_new_email)) and exists (
    select 1 from public.bookings where status = 'pending' or (status = 'confirmed' and start_at > now())
  ) then return 'reservations'; end if;
  update public.google_calendar_account_guard set locked_until = now() + interval '2 minutes' where id = 1;
  return 'ok';
end; $$;

create or replace function public.end_google_calendar_account_change()
returns void language sql security definer set search_path = public as $$
  update public.google_calendar_account_guard set locked_until = null where id = 1;
$$;

create or replace function public.guard_booking_during_google_account_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform 1 from public.google_calendar_account_guard where id = 1 for update;
  if (new.status = 'pending' or (new.status = 'confirmed' and new.start_at > now())) and exists (
    select 1 from public.google_calendar_account_guard where id = 1 and locked_until > now()
  ) then raise exception 'Google Calendar account is being changed' using errcode = '55P03'; end if;
  return new;
end; $$;
drop trigger if exists bookings_google_account_guard on public.bookings;
create trigger bookings_google_account_guard before insert or update of status, start_at on public.bookings
for each row execute function public.guard_booking_during_google_account_change();

revoke all on function public.begin_google_calendar_account_change(text) from public, anon, authenticated;
revoke all on function public.end_google_calendar_account_change() from public, anon, authenticated;
grant execute on function public.begin_google_calendar_account_change(text) to service_role;
grant execute on function public.end_google_calendar_account_change() to service_role;
