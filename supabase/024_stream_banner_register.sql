-- Stream banners and private REGISTER sign-up.
-- Run once in Supabase: SQL Editor -> New query -> paste all of this -> Run. Safe to run twice.
-- Needs 001 through 023 first.
--
-- 1. Product banner + room rules for ANY live (not only booked Shared Page slots). The seller types the
--    next Live # on the comment bot screen, presses Enter, and the private overlay link (012) shows the
--    product's photo, name, price and how to claim it. One banner per shop, so a helper on a laptop can
--    run it for the owner. The overlay reads it with the owner's (or helper's) private overlay link.
-- 2. REGISTER: a shopper comments REGISTER on the live, the Page messages them privately in Messenger,
--    and asks for name, email and phone, reads it back, lets them fix it, then saves them as a customer.

-- ---------- 1. Banners ----------
create table if not exists public.stream_cards (
  shop_id uuid primary key references public.shops(id) on delete cascade,
  featured jsonb,
  rules jsonb,
  updated_at timestamptz not null default now()
);
alter table public.stream_cards enable row level security;
drop policy if exists stream_cards_member on public.stream_cards;
create policy stream_cards_member on public.stream_cards for select to authenticated using (public.is_shop_member(shop_id));
revoke all on public.stream_cards from anon, authenticated;
grant select on public.stream_cards to authenticated;
grant all on public.stream_cards to service_role;

-- Show (or hide, with null) the product banner.
create or replace function public.set_stream_card(p_shop uuid, p_featured jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_shop_member(p_shop) then raise exception 'You can only show your own shop''s products'; end if;
  insert into public.stream_cards(shop_id, featured, updated_at)
  values (p_shop, case when p_featured is null then null else p_featured || jsonb_build_object('at', now()) end, now())
  on conflict (shop_id) do update set featured = excluded.featured, updated_at = now();
end $$;

-- Save the room rules banner: { "on": true/false, "title": "...", "lines": ["...", "..."] }
create or replace function public.set_room_rules(p_shop uuid, p_rules jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_shop_member(p_shop) then raise exception 'You can only change your own shop''s banner'; end if;
  insert into public.stream_cards(shop_id, rules, updated_at)
  values (p_shop, p_rules || jsonb_build_object('at', now()), now())
  on conflict (shop_id) do update set rules = excluded.rules, updated_at = now();
end $$;

-- What the overlay shows. Anyone holding the private overlay link reads only the banner the seller
-- chose to show. A product banner older than 4 hours is treated as finished, so nothing lingers.
create or replace function public.stream_state(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
           'featured', case when (c.featured->>'at')::timestamptz > now() - interval '4 hours' then c.featured end,
           'rules', c.rules)
  from public.overlay_links o
  join public.shop_members m on m.user_id = o.user_id
  join public.stream_cards c on c.shop_id = m.shop_id
  where o.token = p_token and length(p_token) >= 32
  order by (m.role = 'owner') desc, c.updated_at desc
  limit 1;
$$;

grant execute on function public.set_stream_card(uuid, jsonb), public.set_room_rules(uuid, jsonb) to authenticated;
grant execute on function public.stream_state(text) to anon, authenticated;

-- ---------- 2. REGISTER in Messenger ----------
-- One row per REGISTER comment. The Messenger conversation moves it through the steps.
create table if not exists public.fb_registrations (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  live_id uuid references public.lives(id) on delete set null,
  page_id text not null,
  comment_id text not null unique,
  fb_user_id text,            -- the commenter's id on the Page (matches live_claims.buyer_fb_id)
  fb_name text,               -- their Facebook name
  psid text,                  -- their Messenger id for this Page
  step text not null default 'sent' check (step in ('sent','name','email','phone','confirm','fix','fix_name','fix_email','fix_phone','done','failed','stopped')),
  name text, email text, phone text,
  customer_id uuid references public.customers(id) on delete set null,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists fb_registrations_psid_idx on public.fb_registrations(page_id, psid, updated_at desc);
alter table public.fb_registrations enable row level security;
drop policy if exists fb_registrations_member on public.fb_registrations;
create policy fb_registrations_member on public.fb_registrations for select to authenticated using (public.is_shop_member(shop_id));
revoke all on public.fb_registrations from anon, authenticated;
grant select on public.fb_registrations to authenticated;
grant all on public.fb_registrations to service_role;

-- Customers found by their Facebook id get the details they typed.
create index if not exists customers_facebook_idx on public.customers(shop_id, facebook_id);

-- The bot screen updates live as people finish registering.
do $$ begin
  alter publication supabase_realtime add table public.fb_registrations;
exception when others then null; end $$;

notify pgrst, 'reload schema';
