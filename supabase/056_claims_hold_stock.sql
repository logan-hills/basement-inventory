-- 056: Pieces claimed on a live stop being for sale on the website (2026-12-28).
--
-- The website and VIP store sell what free_to_sell says is free. Until now that was the tags in stock minus the pieces
-- owed on open orders, so a piece a shopper had just won on a live could still be bought online until the seller made
-- the orders. Now claims that aren't on an order yet hold their pieces too: live claims from the last 3 days, not
-- practice ones. After 3 days a claim nobody ordered lets go. Shoppers waiting in line count as well, so a piece with
-- a line behind it never goes to the website first. Nothing else changes, and it's safe to run more than once.
create or replace function public.free_to_sell(p_shop uuid)
returns table (variant_id uuid, free int)
language sql stable security definer set search_path = public as $$
  with stock as (
    select u.variant_id, count(*)::int n from public.units u where u.shop_id = p_shop and u.status = 'in_stock' group by 1
  ), owed as (
    select l.variant_id, sum(greatest(0, l.qty - l.picked - l.short))::int n
      from public.order_lines l join public.orders o on o.id = l.order_id
     where o.shop_id = p_shop and o.status in ('open','picking') group by 1
  ), claimed as (
    select c.variant_id, sum(c.qty)::int n from public.live_claims c
     where c.shop_id = p_shop and c.state = 'active' and c.order_id is null and c.source <> 'practice'
       and c.commented_at > now() - interval '3 days' group by 1
  )
  select v.id, greatest(0, coalesce(s.n, 0) - coalesce(o.n, 0) - coalesce(c.n, 0))
    from public.variants v
    left join stock s on s.variant_id = v.id
    left join owed o on o.variant_id = v.id
    left join claimed c on c.variant_id = v.id
   where v.shop_id = p_shop
$$;
revoke execute on function public.free_to_sell(uuid) from public, anon, authenticated;
grant execute on function public.free_to_sell(uuid) to service_role;
