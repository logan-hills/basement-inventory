-- NovaScan plans (Logan approved 2026-12-11): Basic (free, 'stream'), Bot Only ('bot', new), Gem, Crown, Empire, Founder.
-- Run once in Supabase: SQL Editor -> New query -> paste all -> Run. Safe to run twice.
--
-- What it does:
-- 1. Allows the new 'bot' plan (the comment bot and its sales report, $14.99 a month).
-- 2. Team spots per plan: Basic 0, Bot Only 0, Gem 1, Crown 2, Empire 5, Founder 10 (matches src/lib/team.ts).
-- 3. Until card checkout is wired, the Queen and her hosts can turn a seller's paid plan on or off from the Host desk
--    ("Turn on a seller's plan"). Sellers still can't change their own plan. Founder stays as before.
-- Nobody's plan changes when you run this.

-- ---------- 1. Allow the 'bot' plan ----------
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.shops'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%plan%'
  loop
    execute format('alter table public.shops drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.shops add constraint shops_plan_check check (plan in ('stream', 'bot', 'gem', 'crown', 'empire', 'founder'));

-- ---------- 2. Team size per plan (the owner doesn't count) ----------
create or replace function public.team_limit(p_plan text) returns int
language sql immutable as $$
  select case p_plan when 'stream' then 0 when 'bot' then 0 when 'gem' then 1 when 'crown' then 2 when 'empire' then 5
                     when 'founder' then 10 else 0 end;
$$;

-- ---------- 3. Plan guard: hosts may also set paid plans by hand ----------
create or replace function public.guard_shop_plan() returns trigger language plpgsql as $$
declare
  jwt_role text := coalesce(current_setting('request.jwt.claims', true)::json->>'role', '');
  is_owner boolean := current_user in ('postgres', 'supabase_admin') and jwt_role not in ('anon', 'authenticated', 'service_role');
  is_service boolean := is_owner or jwt_role = 'service_role';
  is_host boolean := jwt_role = 'authenticated' and public.is_any_host();
begin
  if tg_op = 'INSERT' then
    if not is_service then new.plan := 'stream'; end if;
    if new.plan = 'founder' and not is_owner then new.plan := 'stream'; end if;
  elsif new.plan is distinct from old.plan then
    if new.plan = 'founder' or old.plan = 'founder' then
      if not (is_owner or is_host) then raise exception 'Founder shops are set by the Queen and her hosts only'; end if;
    elsif not (is_service or is_host) then
      raise exception 'Plans can only be changed through billing';
    end if;
  end if;
  return new;
end $$;

-- Host desk: set a seller's plan by her sign-in email. Founder shops are left alone (use "Free for you and your team").
create or replace function public.set_shop_plan(p_email text, p_plan text) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.is_any_host() then raise exception 'Only the Queen and her hosts can change a plan.'; end if;
  if coalesce(trim(p_email), '') = '' then raise exception 'Type her sign-in email.'; end if;
  if p_plan not in ('stream', 'bot', 'gem', 'crown', 'empire') then raise exception 'Pick Basic, Bot Only, Gem, Crown or Empire.'; end if;
  update public.shops s set plan = p_plan
  where s.plan <> 'founder'
    and s.id in (select m.shop_id from public.shop_members m join auth.users u on u.id = m.user_id
                 where m.role = 'owner' and lower(u.email) = lower(trim(p_email)));
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.set_shop_plan(text, text) from public, anon;
grant execute on function public.set_shop_plan(text, text) to authenticated;

notify pgrst, 'reload schema';

-- Check: every shop and its plan. Your two Basement shops should still say founder.
select name, plan from public.shops order by created_at;
