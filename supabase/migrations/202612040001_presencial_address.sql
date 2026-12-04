alter table public.mentor_settings
  add column if not exists presencial_address text not null default '';
