-- Buy shipping labels inside the app (EasyPost). Logan chose 2026-12-11: each seller pays postage from her own
-- shipping wallet (an EasyPost sub-account), never from the platform. Comes with Crown, Empire and Founder.
-- Run once in Supabase: SQL Editor -> New query -> paste all -> Run. Safe to run twice.
--
-- What it adds:
-- 1. ship_settings: each shop's ship-from address and usual package (members read, the owner saves).
-- 2. ship_accounts: each shop's EasyPost sub-account id and its keys. NOBODY can read this from the app:
--    only the ship-labels server function (service role) uses it.
-- 3. shipping_labels: every label bought (or voided) from the app, with carrier, price and tracking.

-- ---------- 1. Ship-from address ----------
create table if not exists public.ship_settings (
  shop_id uuid primary key references public.shops(id) on delete cascade,
  from_name text, from_company text, from_street1 text, from_street2 text,
  from_city text, from_state text, from_zip text, from_phone text,
  -- The usual package, so most labels need no typing: weight is worked out from the items.
  parcel_length numeric(6,2), parcel_width numeric(6,2), parcel_height numeric(6,2),
  updated_at timestamptz not null default now()
);
alter table public.ship_settings enable row level security;
drop policy if exists ship_settings_read on public.ship_settings;
create policy ship_settings_read on public.ship_settings for select using (public.is_shop_member(shop_id));
drop policy if exists ship_settings_write on public.ship_settings;
create policy ship_settings_write on public.ship_settings for insert with check (public.is_shop_owner(shop_id));
drop policy if exists ship_settings_update on public.ship_settings;
create policy ship_settings_update on public.ship_settings for update using (public.is_shop_owner(shop_id)) with check (public.is_shop_owner(shop_id));
grant select, insert, update on public.ship_settings to authenticated;

-- ---------- 2. The shop's shipping wallet (server only) ----------
create table if not exists public.ship_accounts (
  shop_id uuid primary key references public.shops(id) on delete cascade,
  easypost_user_id text not null,
  prod_key text,
  test_key text,
  created_by uuid,
  created_at timestamptz not null default now()
);
alter table public.ship_accounts enable row level security;
-- No policies on purpose: signed-in people can't read the keys. The server function uses the service role.
revoke all on public.ship_accounts from anon, authenticated;

-- The app may only ask "does my shop have a wallet yet?"
create or replace function public.shop_has_ship_account(p_shop uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_shop_member(p_shop) and exists (select 1 from public.ship_accounts where shop_id = p_shop);
$$;
revoke all on function public.shop_has_ship_account(uuid) from public, anon;
grant execute on function public.shop_has_ship_account(uuid) to authenticated;

-- ---------- 3. Labels bought in the app ----------
create table if not exists public.shipping_labels (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  order_id uuid references public.orders(id) on delete set null,
  kind text not null default 'outbound' check (kind in ('outbound', 'return')),
  shipment_id text not null,
  carrier text, service text, rate numeric(10,2),
  tracking text, label_url text,
  weight_oz numeric(8,2),
  status text not null default 'bought' check (status in ('bought', 'voided', 'void_pending')),
  test boolean not null default false,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists shipping_labels_order_idx on public.shipping_labels(order_id);
create index if not exists shipping_labels_shop_idx on public.shipping_labels(shop_id, created_at desc);
alter table public.shipping_labels enable row level security;
-- Members can see their shop's labels. Only the server function writes them (it checks the shop and plan first).
drop policy if exists shipping_labels_read on public.shipping_labels;
create policy shipping_labels_read on public.shipping_labels for select using (public.is_shop_member(shop_id));
grant select on public.shipping_labels to authenticated;

notify pgrst, 'reload schema';

-- Check: should list the three new tables.
select table_name from information_schema.tables where table_schema = 'public' and table_name in ('ship_settings', 'ship_accounts', 'shipping_labels');
