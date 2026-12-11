-- 040: VIP store sales channel (founder shop only).
-- Each variation can sell on the public website (variants.sell_online, 035), in the VIP store, or both.
-- The VIP store lives behind the VIP Blacq login (blacq-portal Edge Function). That function calls the two
-- functions below with the service role, and only after it has checked the member's session. Nobody else can
-- call them: no anon, no authenticated. VIP-only pieces never go to GoDaddy, so they never show on /shop.

alter table public.variants add column if not exists sell_vip boolean not null default false;

-- Pieces switched to the VIP store, with what is free to sell right now (shelf minus open orders).
-- photo_path is a path in the private item-photos bucket: the caller signs it (service role).
create or replace function public.vip_store_items()
returns table (id uuid, title text, description text, category text, live_number text,
               price_cents int, photo_path text, qty_available int)
language sql stable security definer set search_path = public as $$
  select v.id,
         i.name || case when coalesce(v.label, 'Default') <> 'Default' then ' - ' || v.label else '' end,
         nullif(trim(coalesce(i.description, '')), ''),
         i.category,
         trim(v.live_number),
         round(v.price * 100)::int,
         coalesce(
           (select p.path from public.item_photos p where p.variant_id = v.id order by p.sort limit 1),
           (select p.path from public.item_photos p where p.item_id = i.id and p.variant_id is null order by p.sort limit 1)),
         f.free
    from public.online_store_links l
    join public.shops s on s.id = l.shop_id and s.plan = 'founder'
    join public.variants v on v.shop_id = l.shop_id and v.sell_vip and coalesce(v.price, 0) > 0 and trim(v.live_number) <> '100'
    join public.items i on i.id = v.item_id
    join public.free_to_sell(l.shop_id) f on f.variant_id = v.id
   order by i.category nulls last, i.name, v.label
$$;

-- A VIP member claims a piece: holds the units by putting an open order in NovaScan (so the shelf count, the
-- pick list and the website all see it at once) and returns the order code. Payment happens outside (LaVerne
-- invoices). Raises 'sold_out' when not enough are free, 'not_vip' when the piece isn't in the VIP store.
create or replace function public.vip_claim(p_variant uuid, p_qty int, p_name text, p_email text, p_phone text default null, p_note text default null)
returns table (order_id uuid, order_code text, title text, qty int, price numeric)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  v record; free int; cust uuid; o record; q int := greatest(1, least(coalesce(p_qty, 1), 20));
  t text;
begin
  perform pg_advisory_xact_lock(hashtext('vip_claim:' || p_variant::text));
  select vv.*, i.name as item_name into v
    from public.variants vv join public.items i on i.id = vv.item_id
    join public.online_store_links l on l.shop_id = vv.shop_id
    join public.shops s on s.id = vv.shop_id and s.plan = 'founder'
   where vv.id = p_variant;
  if not found or not v.sell_vip then raise exception 'not_vip'; end if;
  select f.free into free from public.free_to_sell(v.shop_id) f where f.variant_id = p_variant;
  if coalesce(free, 0) < q then raise exception 'sold_out'; end if;
  t := v.item_name || case when coalesce(v.label, 'Default') <> 'Default' then ' (' || v.label || ')' else '' end;

  if nullif(trim(coalesce(p_email, '')), '') is not null then
    select c.id into cust from public.customers c where c.shop_id = v.shop_id and c.email ilike trim(p_email) limit 1;
  end if;
  if cust is null then
    insert into public.customers (shop_id, name, first_name, last_name, email, phone)
    values (v.shop_id, coalesce(nullif(trim(p_name), ''), trim(p_email), 'VIP member'),
            nullif(split_part(trim(coalesce(p_name, '')), ' ', 1), ''),
            nullif(trim(substr(trim(coalesce(p_name, '')), length(split_part(trim(coalesce(p_name, '')), ' ', 1)) + 1)), ''),
            nullif(trim(coalesce(p_email, '')), ''), nullif(trim(coalesce(p_phone, '')), ''))
    returning id into cust;
  end if;

  insert into public.orders (shop_id, customer_id, external_ref, source, status, live_date, total)
  values (v.shop_id, cust, left('VIP claim' || coalesce(': ' || nullif(trim(p_note), ''), ''), 200), 'vip', 'open', current_date, v.price * q)
  returning orders.id, orders.code into o;
  insert into public.order_lines (shop_id, order_id, variant_id, live_number, description, qty, price, sale_key)
  values (v.shop_id, o.id, v.id, trim(v.live_number), t, q, v.price, 'vip:' || gen_random_uuid()::text);

  return query select o.id, o.code, t, q, v.price;
end $$;

revoke execute on function public.vip_store_items() from public, anon, authenticated;
revoke execute on function public.vip_claim(uuid, int, text, text, text, text) from public, anon, authenticated;
grant execute on function public.vip_store_items() to service_role;
grant execute on function public.vip_claim(uuid, int, text, text, text, text) to service_role;
