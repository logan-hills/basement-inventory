-- Online shop sync (GoDaddy store behind dynamicdazzle.com), for founder shops only.
--
-- What it does, every 5 minutes, via the "online-store-sync" Edge Function:
--   1. New website orders come into NovaScan as orders (source 'online') so they show on the pick list
--      and count against stock, exactly like live sales.
--   2. Every variation switched to "Sell online" gets a listing in the online shop (made once), and the
--      online stock is set to what NovaScan has free on the shelf:
--         in-stock tags  minus  pieces still owed on open orders (live + online, not yet picked)
--
-- Privacy: only shops with a row in online_store_links are touched, a row can only be added from the
-- SQL editor, and only for a founder shop. No other seller is affected.
--
-- Run in Supabase: SQL Editor -> New query -> paste all -> Run. Safe to run more than once.
-- Each new website order emails alert_email (LaVerne) from hello@dynamicdazzle.com through Resend.
-- The GoDaddy access token and the Resend API key live ONLY in Edge Function secrets (GODADDY_PAT), never here or in the repo.

-- 1. The "Sell online" switch on each variation.
alter table public.variants add column if not exists sell_online boolean not null default false;

-- 2. Which online store a shop is linked to (set by hand below, founder shops only).
create table if not exists public.online_store_links (
  shop_id uuid primary key references public.shops(id) on delete cascade,
  provider text not null default 'godaddy' check (provider in ('godaddy')),
  store_id text not null,                 -- GoDaddy store id
  location_id text,                       -- GoDaddy inventory location (found on the first run)
  channel_id text,                        -- GoDaddy "Online Store" sales channel (found on the first run)
  enabled boolean not null default false, -- the sync does nothing until this is true
  orders_since timestamptz not null default now(), -- website orders older than this are ignored
  alert_email text,                       -- who gets a 'pack and ship' email for each new website order
  last_run_at timestamptz,
  last_ok_at timestamptz,
  last_error text,
  last_report jsonb,
  created_at timestamptz not null default now()
);
alter table public.online_store_links add column if not exists alert_email text;
alter table public.online_store_links enable row level security;
drop policy if exists online_store_links_read on public.online_store_links;
create policy online_store_links_read on public.online_store_links for select using (public.is_shop_member(shop_id));
revoke insert, update, delete on public.online_store_links from authenticated, anon;
grant select on public.online_store_links to authenticated;

create or replace function public.online_store_founder_only() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select plan from public.shops where id = new.shop_id) is distinct from 'founder' then
    raise exception 'The online shop sync is only for founder shops';
  end if;
  return new;
end $$;
drop trigger if exists online_store_links_founder on public.online_store_links;
create trigger online_store_links_founder before insert or update on public.online_store_links
  for each row execute function public.online_store_founder_only();

-- 3. One row per variation listed online: the GoDaddy ids and the last stock we sent.
create table if not exists public.online_listings (
  variant_id uuid primary key references public.variants(id) on delete cascade,
  shop_id uuid not null references public.shops(id) on delete cascade,
  sku_group_id text,
  sku_id text,
  last_qty int,
  last_price numeric(10,2),
  last_synced_at timestamptz,
  last_error text,
  created_at timestamptz not null default now()
);
create index if not exists online_listings_sku_idx on public.online_listings(shop_id, sku_id);
alter table public.online_listings enable row level security;
drop policy if exists online_listings_read on public.online_listings;
create policy online_listings_read on public.online_listings for select using (public.is_shop_member(shop_id));
revoke insert, update, delete on public.online_listings from authenticated, anon;
grant select on public.online_listings to authenticated;

-- 4. Website orders already brought in (so none is added twice).
create table if not exists public.online_orders (
  shop_id uuid not null references public.shops(id) on delete cascade,
  external_id text not null,              -- GoDaddy order id
  number text,
  order_id uuid references public.orders(id) on delete set null,
  status text,
  created_at timestamptz not null default now(),
  primary key (shop_id, external_id)
);
alter table public.online_orders enable row level security;
drop policy if exists online_orders_read on public.online_orders;
create policy online_orders_read on public.online_orders for select using (public.is_shop_member(shop_id));
revoke insert, update, delete on public.online_orders from authenticated, anon;
grant select on public.online_orders to authenticated;

-- 5. Free-to-sell count per variation: in-stock tags minus pieces still owed on open orders.
create or replace function public.free_to_sell(p_shop uuid)
returns table (variant_id uuid, free int)
language sql stable security definer set search_path = public as $$
  select v.id,
         greatest(0,
           (select count(*) from public.units u where u.variant_id = v.id and u.status = 'in_stock')::int
           - coalesce((select sum(greatest(0, l.qty - l.picked - l.short))
                         from public.order_lines l join public.orders o on o.id = l.order_id
                        where l.variant_id = v.id and o.status in ('open','picking')), 0)::int
         )
    from public.variants v
   where v.shop_id = p_shop
$$;
revoke execute on function public.free_to_sell(uuid) from public, anon, authenticated;

-- The sync (Edge Function, service role) reads and writes these.
grant select, insert, update, delete on public.online_store_links, public.online_listings, public.online_orders to service_role;
grant execute on function public.free_to_sell(uuid) to service_role;
-- It also reads the shop's stock and adds website orders and customers (this project gives service_role nothing by default).
grant select on public.shops, public.items, public.variants, public.units, public.item_photos to service_role;
grant select, insert on public.orders, public.order_lines, public.customers to service_role;

-- 6. Run the sync every 5 minutes. Run this part AFTER deploying the online-store-sync Edge Function
--    (with "Verify JWT" OFF; it does nothing unless a link is enabled and returns no shop data).
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.unschedule('online-store-sync') where exists (select 1 from cron.job where jobname = 'online-store-sync');
select cron.schedule(
  'online-store-sync',
  '*/5 * * * *',
  $$ select net.http_post(
       url := 'https://wmtqtprbgogeyjpaoauv.supabase.co/functions/v1/online-store-sync',
       headers := '{"Content-Type": "application/json"}'::jsonb,
       body := '{}'::jsonb,
       timeout_milliseconds := 60000
     ) $$
);

-- 7. Link The Basement to the Dynamic Dazzle GoDaddy store (the one with the active Online Store).
--    Starts DISABLED. Turn it on with:
--      update public.online_store_links set enabled = true where store_id = '1dea9a25-d954-412c-a163-e2f92e17b254';
insert into public.online_store_links (shop_id, store_id, alert_email)
select id, '1dea9a25-d954-412c-a163-e2f92e17b254', 'LaVerne_q@hotmail.com' from public.shops where name = 'The Basement' and plan = 'founder'
on conflict (shop_id) do update set alert_email = excluded.alert_email;

notify pgrst, 'reload schema';
