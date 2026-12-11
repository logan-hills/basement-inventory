-- 037: VIP Blacq Access applications (Logan, 2026-12-11).
--
-- Shoppers apply on dynamicdazzle.com for "Basement Blacq Access", the SHOPPER loyalty membership
-- (custom pricing, private offers, early access). This is separate from the Nova Ambassadors program
-- (034), which is for sellers.
--
-- PRIVACY: anyone can SEND an application from the website (no sign-in), but only the platform owner
-- (Logan, public.platform_owner from 033) can read, review or delete them. No table grants to anon or
-- authenticated: every access goes through the functions below. Same pattern as 034.
-- Needs 033_orientation_code.sql (public.platform_owner, public.is_platform_owner()).

create table if not exists public.blacq_applications (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  first_name text not null check (length(first_name) between 1 and 80),
  last_name text not null check (length(last_name) between 1 and 80),
  email text not null check (length(email) between 3 and 200),
  phone text not null check (length(phone) between 7 and 40),
  address1 text not null check (length(address1) between 1 and 200),
  address2 text check (address2 is null or length(address2) <= 200),
  city text not null check (length(city) between 1 and 100),
  state text not null check (length(state) between 1 and 60),
  zip text not null check (length(zip) between 3 and 20),
  facebook_name text check (facebook_name is null or length(facebook_name) <= 120),  -- the name they shop under on lives
  how_heard text check (how_heard is null or length(how_heard) <= 200),
  texts_ok boolean not null default false,       -- said yes to texts about member deals
  -- Logan's side
  status text not null default 'new' check (status in ('new', 'approved', 'waitlist', 'declined')),
  notes text check (notes is null or length(notes) <= 4000)
);
create unique index if not exists blacq_applications_email on public.blacq_applications (email); -- always saved lowercase
create index if not exists blacq_applications_created on public.blacq_applications (created_at desc);
alter table public.blacq_applications enable row level security;
revoke all on public.blacq_applications from anon, authenticated;
grant all on public.blacq_applications to service_role;

-- Anyone sends an application. One per email: sending again updates the contact details
-- (Logan's status and notes stay). Returns 'sent' or 'updated'.
create or replace function public.submit_blacq_application(p jsonb)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_email text := lower(trim(coalesce(p->>'email', '')));
  v_phone text := trim(coalesce(p->>'phone', ''));
  existed boolean;
begin
  if coalesce(trim(p->>'first_name'), '') = '' or coalesce(trim(p->>'last_name'), '') = '' then raise exception 'Please enter your first and last name'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Please enter a real email address'; end if;
  if length(regexp_replace(v_phone, '[^0-9]', '', 'g')) < 10 then raise exception 'Please enter your phone number with the area code'; end if;
  if coalesce(trim(p->>'address1'), '') = '' or coalesce(trim(p->>'city'), '') = '' or coalesce(trim(p->>'state'), '') = '' or coalesce(trim(p->>'zip'), '') = '' then
    raise exception 'Please fill in your full mailing address'; end if;
  if coalesce((p->>'agree')::boolean, false) is not true then raise exception 'Please tick the box to say we may contact you about your membership'; end if;
  -- Flood guard.
  if (select count(*) from public.blacq_applications) >= 20000 then raise exception 'We have a lot of applications right now. Please message Dynamic Dazzle Bargain Basement on Messenger.'; end if;

  select exists (select 1 from public.blacq_applications where email = v_email) into existed;
  insert into public.blacq_applications as a
    (first_name, last_name, email, phone, address1, address2, city, state, zip, facebook_name, how_heard, texts_ok)
  values (left(trim(p->>'first_name'), 80), left(trim(p->>'last_name'), 80), v_email, left(v_phone, 40),
     left(trim(p->>'address1'), 200), left(nullif(trim(p->>'address2'), ''), 200), left(trim(p->>'city'), 100),
     left(trim(p->>'state'), 60), left(trim(p->>'zip'), 20), left(nullif(trim(p->>'facebook_name'), ''), 120),
     left(nullif(trim(p->>'how_heard'), ''), 200), coalesce((p->>'texts_ok')::boolean, false))
  on conflict (email) do update set
     first_name = excluded.first_name, last_name = excluded.last_name, phone = excluded.phone,
     address1 = excluded.address1, address2 = excluded.address2, city = excluded.city, state = excluded.state,
     zip = excluded.zip, facebook_name = excluded.facebook_name, how_heard = excluded.how_heard,
     texts_ok = excluded.texts_ok, updated_at = now();
  return case when existed then 'updated' else 'sent' end;
end $$;

-- Logan only: every application, newest first.
create or replace function public.list_blacq_applications()
returns setof public.blacq_applications
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_platform_owner() then raise exception 'Only the platform owner can see applications' using errcode = '42501'; end if;
  return query select * from public.blacq_applications order by created_at desc;
end $$;

-- Logan only: approve / waitlist / decline, and private notes.
create or replace function public.review_blacq_application(p_id uuid, p_status text, p_notes text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_platform_owner() then raise exception 'Only the platform owner can review applications' using errcode = '42501'; end if;
  if p_status not in ('new', 'approved', 'waitlist', 'declined') then raise exception 'Unknown status'; end if;
  update public.blacq_applications set status = p_status, notes = left(nullif(trim(p_notes), ''), 4000), updated_at = now()
   where id = p_id;
end $$;

-- Logan only: remove an application (for example, if the shopper asks).
create or replace function public.delete_blacq_application(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_platform_owner() then raise exception 'Only the platform owner can delete applications' using errcode = '42501'; end if;
  delete from public.blacq_applications where id = p_id;
end $$;

revoke execute on function public.submit_blacq_application(jsonb) from public;
revoke execute on function public.list_blacq_applications() from public, anon;
revoke execute on function public.review_blacq_application(uuid, text, text) from public, anon;
revoke execute on function public.delete_blacq_application(uuid) from public, anon;
grant execute on function public.submit_blacq_application(jsonb) to anon, authenticated;
grant execute on function public.list_blacq_applications() to authenticated;
grant execute on function public.review_blacq_application(uuid, text, text) to authenticated;
grant execute on function public.delete_blacq_application(uuid) to authenticated;
