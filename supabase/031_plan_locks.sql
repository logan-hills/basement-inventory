-- 031: Plan locks in the database (Logan, 2026-12-11: "make sure the subscription tiers shut down the
-- functions not awarded to them").
--
-- The app already hides pages a plan doesn't include (src/components/PlanGate.tsx). This makes the database
-- refuse them too, so typing an address, an old browser tab or a direct API call can't reach them.
--
--   Basic (stream) : going live on the Shared Page, giveaways, profile, reports on lives. No tables below.
--   Bot Only (bot) : lives + live_claims (the comment bot and its report).
--   Gem            : + stock: items, variants, units, locations (bins), movements, item_photos, live_items,
--                    and the item-photos storage folder.
--   Crown and up   : + orders, order_lines, customers.
--   Founder        : everything, always.
--
-- These are RESTRICTIVE policies: they add a plan check on top of the existing "is a member of this shop"
-- policies, never replace them. Nothing is deleted: a shop that moves down a plan keeps its records, hidden
-- until it moves back up. The service role (edge functions, SQL editor) is not affected.
-- Must match FEATURE_PLAN in src/lib/plan.ts. Safe to run more than once.

-- Plan ladder: stream 0 < bot 1 < gem 2 < crown 3 < empire 4; founder = everything.
create or replace function public.plan_can(p_plan text, p_feature text)
returns boolean language sql immutable set search_path = public as $$
  select case
    when p_plan is null or p_plan = 'founder' then true
    else (case p_plan when 'stream' then 0 when 'bot' then 1 when 'gem' then 2 when 'crown' then 3 when 'empire' then 4 else -1 end)
      >= (case p_feature when 'live' then 0 when 'bot' then 1 when 'inventory' then 2 when 'toolkit' then 3 when 'courses' then 4 else 99 end)
  end
$$;

-- Does this shop's plan include the feature? (Shop not found = no.)
create or replace function public.shop_can(p_shop uuid, p_feature text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select public.plan_can(s.plan, p_feature) from public.shops s where s.id = p_shop), false)
$$;

revoke execute on function public.plan_can(text, text) from public, anon;
revoke execute on function public.shop_can(uuid, text) from public, anon;
grant execute on function public.plan_can(text, text) to authenticated, service_role;
grant execute on function public.shop_can(uuid, text) to authenticated, service_role;

-- One restrictive policy per table, for every command (read, add, change, delete).
do $$
declare
  t text;
  f text;
  gates text[][] := array[
    array['lives', 'bot'], array['live_claims', 'bot'],
    array['items', 'inventory'], array['variants', 'inventory'], array['units', 'inventory'],
    array['locations', 'inventory'], array['movements', 'inventory'], array['item_photos', 'inventory'],
    array['live_items', 'inventory'],
    array['orders', 'toolkit'], array['order_lines', 'toolkit'], array['customers', 'toolkit'],
    array['fb_registrations', 'toolkit']
  ];
  i int;
begin
  for i in 1 .. array_length(gates, 1) loop
    t := gates[i][1]; f := gates[i][2];
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('drop policy if exists %I on public.%I', t || '_plan', t);
    execute format(
      'create policy %I on public.%I as restrictive for all to authenticated using (public.shop_can(shop_id, %L)) with check (public.shop_can(shop_id, %L))',
      t || '_plan', t, f, f);
  end loop;
end $$;

-- Item photos in storage: Gem and up (folder name is the shop id).
drop policy if exists item_photos_plan on storage.objects;
create policy item_photos_plan on storage.objects as restrictive for all to authenticated
  using (case when bucket_id = 'item-photos' then public.shop_can(((storage.foldername(name))[1])::uuid, 'inventory') else true end)
  with check (case when bucket_id = 'item-photos' then public.shop_can(((storage.foldername(name))[1])::uuid, 'inventory') else true end);
