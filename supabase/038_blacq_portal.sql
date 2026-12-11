-- 038: Our own invite-only VIP Blacq portal (Logan, 2026-12-11).
--
-- GoDaddy's member sign-in always offers "Create account", and Logan wants the VIP area to be invite-only.
-- So the VIP Blacq Access page is public on GoDaddy and holds our portal (docs/blacq/vip-portal.html).
-- Approved members (037 blacq_applications.status = 'approved') sign in with a one-time link we email from
-- hello@dynamicdazzle.com. There is NO sign-up anywhere: the only way in is an approved application.
-- The VIP content itself lives here and is only handed out by the blacq-portal Edge Function to a member
-- with a valid session, so it is never sitting in the public page.
--
-- Tokens are stored as SHA-256 hashes only. Nothing here is readable by anon or authenticated: the Edge
-- Function uses the service role, and Logan edits the content through the owner-only functions below.
-- Needs 033 (is_platform_owner) and 037 (blacq_applications).

alter table public.blacq_applications add column if not exists invited_at timestamptz;
alter table public.blacq_applications add column if not exists last_sign_in_at timestamptz;

-- One-time sign-in links ('link', short-lived) and signed-in browsers ('session', 30 days).
create table if not exists public.blacq_tokens (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.blacq_applications(id) on delete cascade,
  kind text not null check (kind in ('link', 'session')),
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);
create index if not exists blacq_tokens_app on public.blacq_tokens (application_id, kind, created_at desc);
alter table public.blacq_tokens enable row level security;
revoke all on public.blacq_tokens from anon, authenticated;

-- What members see once signed in. One row; Logan edits it in the app (VIP Blacq members > What members see).
-- deals: [{ "title": "...", "detail": "...", "price": "$25", "link": "https://...", "image": "https://..." }]
create table if not exists public.blacq_content (
  id int primary key default 1 check (id = 1),
  welcome text not null default 'Welcome to Blacq Access. You''re one of our top 50 shoppers, and this is where we say thank you: first look at new arrivals, private offers and your members-only coupon.',
  coupon_code text,
  coupon_note text not null default 'Members-only coupon this quarter: $25 off $100, $15 off $50, or 50% off one item (automatically your lowest-priced item). Excludes purses, makeup, electronics, appliances and other select items.',
  deals jsonb not null default '[]'::jsonb check (jsonb_typeof(deals) = 'array' and jsonb_array_length(deals) <= 40),
  updated_at timestamptz not null default now()
);
alter table public.blacq_content enable row level security;
revoke all on public.blacq_content from anon, authenticated;
insert into public.blacq_content (id) values (1) on conflict (id) do nothing;

-- This project grants the service role nothing by default: the Edge Function needs these.
grant select, insert, update, delete on public.blacq_tokens to service_role;
grant select on public.blacq_content to service_role;
grant select, update on public.blacq_applications to service_role;

-- Logan only: read and change what members see.
create or replace function public.get_blacq_content()
returns public.blacq_content language plpgsql stable security definer set search_path = public as $$
declare c public.blacq_content;
begin
  if not public.is_platform_owner() then raise exception 'Only the platform owner can see this' using errcode = '42501'; end if;
  select * into c from public.blacq_content where id = 1;
  return c;
end $$;

create or replace function public.set_blacq_content(p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare d jsonb := '[]'::jsonb; e jsonb;
begin
  if not public.is_platform_owner() then raise exception 'Only the platform owner can change this' using errcode = '42501'; end if;
  if jsonb_typeof(p->'deals') = 'array' then
    for e in select * from jsonb_array_elements(p->'deals') limit 40 loop
      continue when coalesce(trim(e->>'title'), '') = '';
      d := d || jsonb_build_object(
        'title', left(trim(e->>'title'), 120), 'detail', left(trim(coalesce(e->>'detail', '')), 600),
        'price', left(trim(coalesce(e->>'price', '')), 40),
        'link', case when coalesce(e->>'link', '') ~ '^https://' then left(e->>'link', 500) else '' end,
        'image', case when coalesce(e->>'image', '') ~ '^https://' then left(e->>'image', 500) else '' end);
    end loop;
  end if;
  update public.blacq_content set
    welcome = left(coalesce(nullif(trim(p->>'welcome'), ''), welcome), 1500),
    coupon_code = left(nullif(trim(p->>'coupon_code'), ''), 60),
    coupon_note = left(coalesce(nullif(trim(p->>'coupon_note'), ''), coupon_note), 1000),
    deals = d, updated_at = now()
  where id = 1;
end $$;

revoke execute on function public.get_blacq_content() from public, anon;
revoke execute on function public.set_blacq_content(jsonb) from public, anon;
grant execute on function public.get_blacq_content() to authenticated;
grant execute on function public.set_blacq_content(jsonb) to authenticated;

-- Moving a member off 'approved' signs them out everywhere.
create or replace function public.blacq_signout_on_status()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'approved' and new.status <> 'approved' then
    delete from public.blacq_tokens where application_id = new.id;
  end if;
  return new;
end $$;
drop trigger if exists blacq_signout_on_status on public.blacq_applications;
create trigger blacq_signout_on_status after update of status on public.blacq_applications
  for each row execute function public.blacq_signout_on_status();
