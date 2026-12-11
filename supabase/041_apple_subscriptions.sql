-- Apple subscriptions in the iPhone app (Logan, 2026-12-11): Apple in the app, Square on the website.
-- RevenueCat tells our revenuecat-webhook function when a seller buys, renews, cancels or runs out;
-- the function sets the shop's plan. This file only adds a note of WHERE a plan came from, so that:
--   * an Apple subscription running out moves the shop back to Basic, and
--   * a plan the Queen or a host turned on by hand (Square on the website) is never touched by Apple.
-- Founder shops are never changed by billing (the plan guard already blocks it).
-- Nobody's plan changes when you run this.

alter table public.shops add column if not exists plan_source text not null default 'manual';
do $$ begin
  alter table public.shops add constraint shops_plan_source_check check (plan_source in ('manual', 'apple'));
exception when duplicate_object then null; end $$;

-- Hosts setting a plan by hand (Host desk) marks it as hand-set, so Apple leaves it alone.
create or replace function public.set_shop_plan(p_email text, p_plan text) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.is_any_host() then raise exception 'Only the Queen and her hosts can change a plan.'; end if;
  if coalesce(trim(p_email), '') = '' then raise exception 'Type her sign-in email.'; end if;
  if p_plan not in ('stream', 'bot', 'gem', 'crown', 'empire') then raise exception 'Pick Basic, Bot Only, Gem, Crown or Empire.'; end if;
  update public.shops s set plan = p_plan, plan_source = 'manual'
  where s.plan <> 'founder'
    and s.id in (select m.shop_id from public.shop_members m join auth.users u on u.id = m.user_id
                 where m.role = 'owner' and lower(u.email) = lower(trim(p_email)));
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.set_shop_plan(text, text) from public, anon;
grant execute on function public.set_shop_plan(text, text) to authenticated;

-- Check: every shop, its plan and where the plan came from.
select name, plan, plan_source from public.shops order by created_at;
