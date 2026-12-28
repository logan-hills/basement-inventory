-- 054: Enterprise accounts and Facebook Live Codes (Logan, 2026-12-27).
-- Run once in Supabase: SQL Editor -> New query -> paste all of this -> Run. Safe to run twice.
-- Needs 018, 022, 029, 031, 033 and 041 first. Nobody's plan or bookings change when you run it.
--
-- A seller who owns a Facebook Page other sellers use can share it in NovaScan:
--   1. She contacts sales from the Plans page (a request on the Host desk).
--   2. A Founder host turns on Enterprise for her shop. Enterprise is never sold at checkout.
--   3. She sets up her Page, connects Facebook once, and makes a Facebook Live Code for each seller.
--   4. The seller types the code and can book time and go live on that Page. Any plan works, Basic included.
-- Codes work once and expire after 14 days. A shared Page shares ONLY its calendar: seller names, show titles
-- and times. Stock, customers, orders and sales stay inside each seller's own shop, exactly as before.

-- ---------- 1. The Enterprise plan: everything in Empire, plus sharing a Page ----------
alter table public.shops drop constraint if exists shops_plan_check;
alter table public.shops add constraint shops_plan_check check (plan in ('stream', 'bot', 'gem', 'crown', 'empire', 'enterprise', 'founder'));

create or replace function public.team_limit(p_plan text) returns int
language sql immutable as $$
  select case p_plan when 'stream' then 0 when 'bot' then 0 when 'gem' then 1 when 'crown' then 2 when 'empire' then 5
                     when 'enterprise' then 5 when 'founder' then 10 else 0 end;
$$;

create or replace function public.plan_can(p_plan text, p_feature text)
returns boolean language sql immutable set search_path = public as $$
  select case
    when p_plan is null or p_plan = 'founder' then true
    else (case p_plan when 'stream' then 0 when 'bot' then 1 when 'gem' then 2 when 'crown' then 3 when 'empire' then 4 when 'enterprise' then 5 else -1 end)
      >= (case p_feature when 'live' then 0 when 'bot' then 1 when 'inventory' then 2 when 'toolkit' then 3 when 'courses' then 4 when 'pages' then 5 else 99 end)
  end
$$;

-- Plan guard, as in 029, plus: Enterprise is turned on and off by a Founder host only. A Stan or Apple payment
-- event for the same person leaves an Enterprise shop alone instead of moving it to a smaller plan.
create or replace function public.guard_shop_plan() returns trigger language plpgsql as $$
declare
  jwt_role text := coalesce(nullif(current_setting('request.jwt.claims', true), '')::json->>'role', '');
  is_owner boolean := current_user in ('postgres', 'supabase_admin') and jwt_role not in ('anon', 'authenticated', 'service_role');
  is_service boolean := is_owner or jwt_role = 'service_role';
  is_host boolean := jwt_role = 'authenticated' and public.is_any_host();
begin
  if tg_op = 'INSERT' then
    if not is_service then new.plan := 'stream'; end if;
    if new.plan in ('founder', 'enterprise') and not is_owner then new.plan := 'stream'; end if;
  elsif new.plan is distinct from old.plan then
    if new.plan = 'founder' or old.plan = 'founder' then
      if not (is_owner or is_host) then raise exception 'Founder shops are set by the Queen and her hosts only'; end if;
    elsif old.plan = 'enterprise' and not (is_owner or is_host) and is_service then
      new.plan := old.plan; new.plan_source := old.plan_source;
    elsif new.plan = 'enterprise' and not (is_owner or is_host) then
      raise exception 'Enterprise accounts are turned on by our team. Contact sales from the Plans page.';
    elsif not (is_service or is_host) then
      raise exception 'Plans can only be changed through billing';
    end if;
  end if;
  return new;
end $$;

create or replace function public.set_shop_plan(p_email text, p_plan text) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.is_any_host() then raise exception 'Only the Queen and her hosts can change a plan.'; end if;
  if coalesce(trim(p_email), '') = '' then raise exception 'Type her sign-in email.'; end if;
  if p_plan not in ('stream', 'bot', 'gem', 'crown', 'empire', 'enterprise') then raise exception 'Pick Basic, Bot Only, Gem, Crown, Empire or Enterprise.'; end if;
  update public.shops s set plan = p_plan, plan_source = 'manual'
  where s.plan <> 'founder'
    and s.id in (select m.shop_id from public.shop_members m join auth.users u on u.id = m.user_id
                 where m.role = 'owner' and lower(u.email) = lower(trim(p_email)));
  get diagnostics n = row_count;
  return n;
end $$;

-- "Contact sales" lands on the Host desk with the other requests.
alter table public.host_requests drop constraint if exists host_requests_kind_check;
alter table public.host_requests add constraint host_requests_kind_check check (kind in ('coaching', 'queen', 'orientation', 'enterprise'));

-- ---------- 2. Who may share a Page ----------
-- Only the owner of an Enterprise (or Founder) shop.
create or replace function public.can_share_pages(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.shop_members m join public.shops s on s.id = m.shop_id
                 where m.user_id = p_user and m.role = 'owner' and public.plan_can(s.plan, 'pages'));
$$;

-- Is this Page open for new sellers and bookings? The community calendar always is. Another Page is
-- while the person who set it up still has Enterprise.
create or replace function public.stage_sharing_on(p_stage uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select st.open_to_all or public.can_share_pages(st.created_by) from public.stages st where st.id = p_stage), false);
$$;
revoke all on function public.can_share_pages(uuid), public.stage_sharing_on(uuid) from public, anon, authenticated;
grant execute on function public.can_share_pages(uuid), public.stage_sharing_on(uuid) to service_role;

-- What the app asks: may I share a Page?
create or replace function public.may_share_pages() returns boolean
language sql stable security definer set search_path = public as $$ select public.can_share_pages(auth.uid()); $$;

-- Before: any signed-in account could add a shared Page and fill in any column. Now: Enterprise only, and only its name.
drop policy if exists stages_insert on public.stages;
create policy stages_insert on public.stages for insert to authenticated with check (created_by = auth.uid() and public.may_share_pages());
revoke insert on public.stages from authenticated;
grant insert (name) on public.stages to authenticated;

-- ---------- 3. Facebook Live Codes ----------
create table if not exists public.live_codes (
  code text primary key,
  stage_id uuid not null references public.stages(id) on delete cascade,
  -- Who the Page owner made it for (her own note).
  name text check (name is null or length(name) <= 80),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  used_by uuid references auth.users(id) on delete set null,
  used_at timestamptz
);
create index if not exists live_codes_stage_idx on public.live_codes(stage_id);
alter table public.live_codes enable row level security;
-- Only that Page's hosts can see its codes. Nobody writes the table directly.
drop policy if exists live_codes_host on public.live_codes;
create policy live_codes_host on public.live_codes for select to authenticated using (public.is_stage_host(stage_id));
revoke all on public.live_codes from anon, authenticated;
grant select on public.live_codes to authenticated;
grant all on public.live_codes to service_role;

create or replace function public.create_live_code(p_stage uuid, p_name text default null) returns text
language plpgsql security definer set search_path = public as $$
declare v_code text; b bytea; i int; alphabet text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
begin
  if not public.is_stage_host(p_stage) then raise exception 'Only a host of this Page can make a Facebook Live Code'; end if;
  if exists (select 1 from public.stages where id = p_stage and open_to_all) then raise exception 'Every seller is already on the community calendar, so it doesn''t need codes.'; end if;
  if not public.stage_sharing_on(p_stage) then raise exception 'Sharing this Page needs an active Enterprise account. Contact sales from the Plans page.'; end if;
  if (select count(*) from public.live_codes where stage_id = p_stage and used_at is null and expires_at > now()) >= 100 then
    raise exception 'You have 100 codes waiting. Cancel some you don''t need first.';
  end if;
  loop
    -- Random bytes from gen_random_uuid (skipping the two fixed ones), so codes can't be guessed.
    b := uuid_send(gen_random_uuid()); v_code := '';
    foreach i in array array[0, 1, 2, 3, 4, 5, 9, 10] loop v_code := v_code || substr(alphabet, 1 + get_byte(b, i) % 32, 1); end loop;
    exit when not exists (select 1 from public.live_codes where code = v_code);
  end loop;
  insert into public.live_codes(code, stage_id, name, created_by) values (v_code, p_stage, left(nullif(trim(p_name), ''), 80), auth.uid());
  return v_code;
end $$;

create or replace function public.cancel_live_code(p_code text) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.live_codes where code = upper(regexp_replace(p_code, '[^A-Za-z0-9]', '', 'g')) and used_at is null and public.is_stage_host(stage_id);
end $$;

-- Type a code, join the Page. Returns the Page's id. (The old 6-letter code still works for the community calendar only.
-- Members of a Page can read that old code, so it must never open an Enterprise Page.)
create or replace function public.join_stage(p_code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')); c public.live_codes; v_stage uuid; v_shop uuid;
begin
  if auth.uid() is null then raise exception 'Please sign in first'; end if;
  if public.is_team_only() then raise exception 'Shared Pages are for shop owners. Ask your shop owner to book the live.'; end if;
  select * into c from public.live_codes where code = v_code for update;
  if found then
    -- Already on that Page: nothing to do, and an unused code stays good for someone else.
    if exists (select 1 from public.stage_members where stage_id = c.stage_id and user_id = auth.uid()) then return c.stage_id; end if;
    if c.used_at is not null or c.expires_at <= now() then
      raise exception 'That Facebook Live Code was already used or has expired. Ask the Page owner for a new one.';
    end if;
    if not public.stage_sharing_on(c.stage_id) then raise exception 'This Page isn''t taking new sellers right now. Ask the Page owner.'; end if;
    v_stage := c.stage_id;
    update public.live_codes set used_by = auth.uid(), used_at = now() where code = c.code;
  else
    select id into v_stage from public.stages where invite_code = v_code and open_to_all;
    if v_stage is null then raise exception 'That Facebook Live Code was not found. Check it with the Page owner.'; end if;
  end if;
  select m.shop_id into v_shop from public.shop_members m where m.user_id = auth.uid() order by m.created_at limit 1;
  insert into public.stage_members(stage_id, user_id, shop_id, display_name)
  values (v_stage, auth.uid(), v_shop, public.my_name())
  on conflict (stage_id, user_id) do nothing;
  return v_stage;
end $$;

-- ---------- 4. Booking and removing ----------
-- prepare_slot as in 018, plus: no new bookings on a Page whose Enterprise account has ended. Booked lives still run.
create or replace function public.prepare_slot() returns trigger
language plpgsql security definer set search_path = public as $$
declare m record;
begin
  select * into m from public.stage_members where stage_id = new.stage_id and user_id = auth.uid();
  if m is null then raise exception 'Join this shared Page before booking'; end if;
  if not public.stage_sharing_on(new.stage_id) then raise exception 'This Page isn''t taking bookings right now. Ask the Page owner.'; end if;
  if new.starts_at < now() - interval '1 minute' then raise exception 'That start time has already passed'; end if;
  new.user_id := auth.uid();
  new.shop_id := m.shop_id;
  new.seller_name := m.display_name;
  new.status := 'booked';
  new.fb_live_video_id := null; new.went_live_at := null; new.ended_at := null; new.last_error := null;
  if new.live_id is not null and not exists (select 1 from public.lives l where l.id = new.live_id and l.shop_id = m.shop_id) then
    new.live_id := null;
  end if;
  new.featured := null;
  return new;
end $$;

-- set_stage_member as in 010, plus: the person who set the Page up can't be removed or changed by another host,
-- and removing a seller also cancels a live that already has its key but hasn't started.
create or replace function public.set_stage_member(p_stage uuid, p_user uuid, p_role text default null, p_name text default null, p_remove boolean default false)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_stage_host(p_stage) and not (p_user = auth.uid() and p_role is null) then raise exception 'Only a host can do that'; end if;
  if (p_remove or p_role is not null) and exists (select 1 from public.stages where id = p_stage and created_by = p_user) then
    raise exception 'The person who set up this Page stays its host';
  end if;
  if p_remove then
    delete from public.stage_members where stage_id = p_stage and user_id = p_user;
    update public.live_slots set status = 'cancelled' where stage_id = p_stage and user_id = p_user and status in ('booked', 'preparing', 'ready');
    return;
  end if;
  update public.stage_members set
    role = coalesce(case when p_role in ('host','seller') then p_role end, role),
    display_name = coalesce(nullif(trim(p_name), ''), display_name)
  where stage_id = p_stage and user_id = p_user;
end $$;

revoke execute on function public.may_share_pages(), public.create_live_code(uuid, text), public.cancel_live_code(text), public.join_stage(text),
  public.set_stage_member(uuid, uuid, text, text, boolean), public.set_shop_plan(text, text) from public, anon;
grant execute on function public.may_share_pages(), public.create_live_code(uuid, text), public.cancel_live_code(text), public.join_stage(text),
  public.set_stage_member(uuid, uuid, text, text, boolean), public.set_shop_plan(text, text) to authenticated;

notify pgrst, 'reload schema';

-- Check: every shared Page and whether it can be shared.
select name, open_to_all, public.stage_sharing_on(id) as sharing_on from public.stages order by created_at;
