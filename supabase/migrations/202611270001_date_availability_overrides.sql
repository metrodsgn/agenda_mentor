alter table public.mentor_settings
  add column if not exists availability_overrides jsonb not null default '{}'::jsonb;
