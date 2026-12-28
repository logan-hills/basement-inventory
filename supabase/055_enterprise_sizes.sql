-- 055: Enterprise is priced by how many sellers share the Page (Logan, 2026-12-27).
-- Run once in Supabase: SQL Editor -> New query -> paste all of this -> Run. Safe to run twice. Needs 054 first.
--
-- Up to 5 sellers $99.99 a month, up to 15 $249.99, up to 40 $499.99, bigger Pages by quote. The prices live in the app
-- (src/lib/plan.ts); this file holds each Enterprise shop's seller limit and makes it stick.
-- Who counts: every seller and co-host on the owner's shared Pages, once each. The owner doesn't count.
-- Nobody is ever removed by this file, or when a limit goes down: the owner just can't add more until there's room.

create table if not exists public.enterprise_accounts (
  shop_id uuid primary key references public.shops(id) on delete cascade,
  seller_limit int not null default 5 check (seller_limit between 1 and 1000),
  updated_at timestamptz not null default now()
);
alter table public.enterprise_accounts enable row level security;
-- No policies on purpose: the app reads it through page_seats and only a Founder host changes it, through set_shop_plan.
revoke all on public.enterprise_accounts from anon, authenticated;
grant all on public.enterprise_accounts to service_role;

-- How many sellers this Page's owner may have. null = no limit (the community calendar and Founder shops).
create or replace function public.page_seller_limit(p_owner uuid) returns int
language sql stable security definer set search_path = public as $$
  select case when bool_or(s.plan is null or s.plan = 'founder') then null else coalesce(max(e.seller_limit), 5) end
  from public.shop_members m join public.shops s on s.id = m.shop_id left join public.enterprise_accounts e on e.shop_id = s.id
  where m.user_id = p_owner and m.role = 'owner';
$$;
-- Different people across all of the owner's Pages, not counting the owner.
create or replace function public.page_sellers_used(p_owner uuid) returns int
language sql stable security definer set search_path = public as $$
  select count(distinct sm.user_id)::int from public.stage_members sm join public.stages st on st.id = sm.stage_id
  where st.created_by = p_owner and not st.open_to_all and sm.user_id <> p_owner;
$$;
create or replace function public.page_codes_waiting(p_owner uuid) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from public.live_codes c join public.stages st on st.id = c.stage_id
  where st.created_by = p_owner and not st.open_to_all and c.used_at is null and c.expires_at > now();
$$;
revoke all on function public.page_seller_limit(uuid), public.page_sellers_used(uuid), public.page_codes_waiting(uuid) from public, anon, authenticated;
grant execute on function public.page_seller_limit(uuid), public.page_sellers_used(uuid), public.page_codes_waiting(uuid) to service_role;

-- For Host tools: sellers used, codes waiting and the limit. Only that Page's hosts get an answer.
create or replace function public.page_seats(p_stage uuid) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('used', public.page_sellers_used(st.created_by), 'waiting', public.page_codes_waiting(st.created_by),
                           'seat_limit', public.page_seller_limit(st.created_by))
  from public.stages st where st.id = p_stage and not st.open_to_all and public.is_stage_host(st.id);
$$;

-- set_shop_plan as in 054, plus the seller limit for Enterprise. Left out = keep her limit, or 5 for a new account.
drop function if exists public.set_shop_plan(text, text);
create or replace function public.set_shop_plan(p_email text, p_plan text, p_sellers int default null) returns int
language plpgsql security definer set search_path = public as $$
declare ids uuid[];
begin
  if not public.is_any_host() then raise exception 'Only the Queen and her hosts can change a plan.'; end if;
  if coalesce(trim(p_email), '') = '' then raise exception 'Type her sign-in email.'; end if;
  if p_plan not in ('stream', 'bot', 'gem', 'crown', 'empire', 'enterprise') then raise exception 'Pick Basic, Bot Only, Gem, Crown, Empire or Enterprise.'; end if;
  if p_plan = 'enterprise' and p_sellers is not null and p_sellers not between 1 and 1000 then raise exception 'Pick between 1 and 1,000 sellers.'; end if;
  with changed as (
    update public.shops s set plan = p_plan, plan_source = 'manual'
    where s.plan <> 'founder'
      and s.id in (select m.shop_id from public.shop_members m join auth.users u on u.id = m.user_id
                   where m.role = 'owner' and lower(u.email) = lower(trim(p_email)))
    returning s.id)
  select array_agg(id) into ids from changed;
  if p_plan = 'enterprise' and ids is not null then
    insert into public.enterprise_accounts(shop_id, seller_limit) select unnest(ids), coalesce(p_sellers, 5)
    on conflict (shop_id) do update set seller_limit = coalesce(p_sellers, enterprise_accounts.seller_limit), updated_at = now();
  end if;
  return coalesce(array_length(ids, 1), 0);
end $$;

-- create_live_code as in 054, plus: waiting codes hold a spot, so an owner never invites more sellers than she has room for.
create or replace function public.create_live_code(p_stage uuid, p_name text default null) returns text
language plpgsql security definer set search_path = public as $$
declare v_code text; b bytea; i int; alphabet text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; v_owner uuid; v_limit int;
begin
  if not public.is_stage_host(p_stage) then raise exception 'Only a host of this Page can make a Facebook Live Code'; end if;
  if exists (select 1 from public.stages where id = p_stage and open_to_all) then raise exception 'Every seller is already on the community calendar, so it doesn''t need codes.'; end if;
  if not public.stage_sharing_on(p_stage) then raise exception 'Sharing this Page needs an active Enterprise account. Contact sales from the Plans page.'; end if;
  select created_by into v_owner from public.stages where id = p_stage;
  -- One at a time per owner, so two taps at once can't slip past the limit.
  perform pg_advisory_xact_lock(hashtextextended('page_seats:' || v_owner::text, 0));
  v_limit := public.page_seller_limit(v_owner);
  if v_limit is not null and public.page_sellers_used(v_owner) + public.page_codes_waiting(v_owner) >= v_limit then
    raise exception 'All % seller spots are taken or have a code waiting. Cancel a code, remove a seller, or contact sales for more spots.', v_limit;
  end if;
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

-- join_stage as in 054, plus: a code can't add a seller past the limit (it may have gone down since the code was made).
create or replace function public.join_stage(p_code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')); c public.live_codes; v_stage uuid; v_shop uuid; v_owner uuid; v_limit int;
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
    select created_by into v_owner from public.stages where id = c.stage_id;
    perform pg_advisory_xact_lock(hashtextextended('page_seats:' || v_owner::text, 0));
    v_limit := public.page_seller_limit(v_owner);
    -- Someone already on another of the owner's Pages doesn't use a second spot.
    if v_limit is not null and public.page_sellers_used(v_owner) >= v_limit
       and not exists (select 1 from public.stage_members sm join public.stages st on st.id = sm.stage_id
                       where st.created_by = v_owner and not st.open_to_all and sm.user_id = auth.uid()) then
      raise exception 'This Page is full right now. Ask the Page owner to make room. Your code still works until it expires.';
    end if;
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

revoke execute on function public.page_seats(uuid), public.set_shop_plan(text, text, int), public.create_live_code(uuid, text), public.join_stage(text) from public, anon;
grant execute on function public.page_seats(uuid), public.set_shop_plan(text, text, int), public.create_live_code(uuid, text), public.join_stage(text) to authenticated;

notify pgrst, 'reload schema';

-- Check: each Enterprise shop and its seller limit (no rows is fine until the first one is turned on).
select s.name, coalesce(e.seller_limit, 5) as seller_limit from public.shops s left join public.enterprise_accounts e on e.shop_id = s.id where s.plan = 'enterprise';
