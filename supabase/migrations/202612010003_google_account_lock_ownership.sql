alter table public.google_calendar_account_guard
  add column if not exists operation_id uuid;

-- Old application versions must fail closed: they do not carry an ownership token.
create or replace function public.begin_google_calendar_account_change(p_new_email text)
returns text language sql security definer set search_path = pg_catalog, public as $$
  select 'operation_required'::text;
$$;
create or replace function public.end_google_calendar_account_change()
returns void language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  return;
end;
$$;

create or replace function public.begin_google_calendar_account_change_v2(p_new_email text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  current_email text;
  operation_token uuid;
  current_lock timestamptz;
begin
  select locked_until into current_lock
  from public.google_calendar_account_guard where id = 1 for update;
  if current_lock > clock_timestamp() then
    return jsonb_build_object('status', 'locked');
  end if;
  select connected_email into current_email from public.google_oauth_tokens where id = 1;
  if (p_new_email is null or current_email is null or lower(current_email) <> lower(p_new_email)) and exists (
    select 1 from public.bookings where status = 'pending' or (status = 'confirmed' and start_at > clock_timestamp())
  ) then return jsonb_build_object('status', 'reservations'); end if;
  operation_token := gen_random_uuid();
  update public.google_calendar_account_guard
    set operation_id = operation_token, locked_until = clock_timestamp() + interval '2 minutes'
    where id = 1;
  return jsonb_build_object('status', 'ok', 'token', operation_token::text);
end; $$;

create or replace function public.end_google_calendar_account_change_v2(p_operation_token uuid)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  update public.google_calendar_account_guard
    set operation_id = null, locked_until = null
    where id = 1 and operation_id = p_operation_token and locked_until > clock_timestamp();
  return found;
end; $$;

create or replace function public.complete_google_calendar_account_change(
  p_operation_token uuid,
  p_encrypted_refresh_token text,
  p_scopes text[],
  p_email text
)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  perform 1 from public.google_calendar_account_guard
    where id = 1 and operation_id = p_operation_token and locked_until > clock_timestamp()
    for update;
  if not found then return false; end if;
  perform set_config('app.google_calendar_account_operation', p_operation_token::text, true);
  insert into public.google_oauth_tokens (id, encrypted_refresh_token, scopes, connected_email, updated_at)
    values (1, p_encrypted_refresh_token, p_scopes, p_email, clock_timestamp())
    on conflict (id) do update set
      encrypted_refresh_token = excluded.encrypted_refresh_token,
      scopes = excluded.scopes,
      connected_email = excluded.connected_email,
      updated_at = excluded.updated_at;
  return true;
end; $$;

create or replace function public.disconnect_google_calendar_account(p_operation_token uuid)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  perform 1 from public.google_calendar_account_guard
    where id = 1 and operation_id = p_operation_token and locked_until > clock_timestamp()
    for update;
  if not found then return false; end if;
  perform set_config('app.google_calendar_account_operation', p_operation_token::text, true);
  delete from public.google_oauth_tokens where id = 1;
  return found;
end; $$;

create or replace function public.require_google_calendar_account_operation()
returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  operation_setting text;
  operation_token uuid;
begin
  operation_setting := current_setting('app.google_calendar_account_operation', true);
  begin operation_token := nullif(operation_setting, '')::uuid;
  exception when invalid_text_representation then operation_token := null;
  end;
  perform 1 from public.google_calendar_account_guard
    where id = 1 and operation_id = operation_token and locked_until > clock_timestamp()
    for update;
  if not found then
    raise exception 'Google Calendar account operation is missing or expired' using errcode = '55P03';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end; $$;

drop trigger if exists google_oauth_tokens_operation_guard on public.google_oauth_tokens;
create trigger google_oauth_tokens_operation_guard
  before insert or update or delete on public.google_oauth_tokens
  for each row execute function public.require_google_calendar_account_operation();

revoke all on function public.begin_google_calendar_account_change(text) from public, anon, authenticated;
revoke all on function public.end_google_calendar_account_change() from public, anon, authenticated;
revoke all on function public.begin_google_calendar_account_change_v2(text) from public, anon, authenticated;
revoke all on function public.end_google_calendar_account_change_v2(uuid) from public, anon, authenticated;
revoke all on function public.complete_google_calendar_account_change(uuid, text, text[], text) from public, anon, authenticated;
revoke all on function public.disconnect_google_calendar_account(uuid) from public, anon, authenticated;
revoke all on function public.require_google_calendar_account_operation() from public, anon, authenticated;
grant execute on function public.begin_google_calendar_account_change_v2(text) to service_role;
grant execute on function public.end_google_calendar_account_change_v2(uuid) to service_role;
grant execute on function public.complete_google_calendar_account_change(uuid, text, text[], text) to service_role;
grant execute on function public.disconnect_google_calendar_account(uuid) to service_role;
