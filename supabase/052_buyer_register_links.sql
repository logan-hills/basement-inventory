-- 052: Buyer registration LINKS (Logan, Dec 18 2026).
-- A shopper who comments REGISTER gets a private message with a link to a short form (name, email, phone,
-- shipping address). What they type is saved ONLY in the shop whose live they commented on: customers are
-- private to each seller. Each shop also gets its own store link (no Facebook needed) to share anywhere.
-- Run in the Supabase SQL editor. Safe to run twice.

-- 1. Personal links from a REGISTER comment: one secret token per comment.
alter table public.fb_registrations add column if not exists token text;
create unique index if not exists fb_registrations_token_idx on public.fb_registrations(token) where token is not null;
alter table public.fb_registrations drop constraint if exists fb_registrations_step_check;
alter table public.fb_registrations add constraint fb_registrations_step_check
  check (step in ('sent','link','name','email','phone','confirm','fix','fix_name','fix_email','fix_phone','done','failed','stopped'));

-- 2. Each shop's own store registration link: novascanapp.com/#/join/<register_code>
alter table public.shops add column if not exists register_code text;
update public.shops set register_code = substr(replace(gen_random_uuid()::text, '-', ''), 1, 10) where register_code is null;
alter table public.shops alter column register_code set default substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);
create unique index if not exists shops_register_code_idx on public.shops(register_code);

-- 3. Customers who signed up through a link (for the "Registered" badge on Customers).
alter table public.customers add column if not exists registered_at timestamptz;

notify pgrst, 'reload schema';
