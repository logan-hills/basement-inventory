-- 057: Wall drops (Logan, 2026-12-30): sell from regular Facebook posts, not only from a live.
-- Run once in Supabase: SQL Editor -> New query -> paste all of this -> Run. Safe to run twice. Needs 054, 055 and 056.
-- Run it BEFORE the new version of the app goes live, and deploy the wall-drops Edge Function (Verify JWT OFF) with it.
--
-- A seller picks pieces, NovaScan posts them on the connected Facebook Page (photo, Live #, price), shoppers claim in the
-- comments, first come first served, and the wall-drops function reads those comments every minute, day and night.
--
-- Each wall drop owns a row in `lives` (kind = 'wall'), so its items, claims, orders and reports work like a live's.
-- It is saved as 'done' from the start, so it never shows as a planned show on a calendar or on the website.
--
-- It is an add-on: $9.99 a month on top of Gem or higher. Founder shops have it free. shop_addons says who has it.

-- ---------- 1. The add-on ----------
create table if not exists public.shop_addons (
  shop_id uuid not null references public.shops(id) on delete cascade,
  addon text not null check (addon in ('wall_drops')),
  source text not null default 'manual' check (source in ('manual', 'stan', 'apple')),
  created_at timestamptz not null default now(),
  primary key (shop_id, addon)
);
alter table public.shop_addons enable row level security;
revoke all on public.shop_addons from anon, authenticated;
grant all on public.shop_addons to service_role;

create or replace function public.shop_has_addon(p_shop uuid, p_addon text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select s.plan is null or s.plan = 'founder'
      or (public.plan_can(s.plan, 'inventory') and exists (select 1 from public.shop_addons a where a.shop_id = s.id and a.addon = p_addon))
    from public.shops s where s.id = p_shop), false);
$$;
revoke all on function public.shop_has_addon(uuid, text) from public, anon, authenticated;
grant execute on function public.shop_has_addon(uuid, text) to service_role;

-- What the app asks: does my shop have this add-on?
create or replace function public.my_addon(p_shop uuid, p_addon text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_shop_member(p_shop) and public.shop_has_addon(p_shop, p_addon);
$$;

-- The Host desk turns it on or off by the seller's sign-in email. Returns how many shops changed.
create or replace function public.set_shop_addon(p_email text, p_addon text, p_on boolean) returns int
language plpgsql security definer set search_path = public as $$
declare ids uuid[];
begin
  if not public.is_any_host() then raise exception 'Only the Queen and her hosts can change an add-on.'; end if;
  if p_addon <> 'wall_drops' then raise exception 'Unknown add-on.'; end if;
  select array_agg(m.shop_id) into ids from public.shop_members m join auth.users u on u.id = m.user_id
   where m.role = 'owner' and lower(u.email) = lower(trim(coalesce(p_email, '')));
  if ids is null then return 0; end if;
  if p_on then
    if not exists (select 1 from public.shops s where s.id = any(ids) and public.plan_can(s.plan, 'inventory')) then
      raise exception 'Wall drops work with Gem and higher, because the pieces come from Stock. Turn on that plan first.';
    end if;
    insert into public.shop_addons(shop_id, addon) select unnest(ids), p_addon
      on conflict (shop_id, addon) do update set source = 'manual';
  else
    delete from public.shop_addons where shop_id = any(ids) and addon = p_addon;
  end if;
  return array_length(ids, 1);
end $$;

-- "Ask for wall drops" lands on the Host desk.
alter table public.host_requests drop constraint if exists host_requests_kind_check;
alter table public.host_requests add constraint host_requests_kind_check check (kind in ('coaching', 'queen', 'orientation', 'enterprise', 'walldrops'));

-- ---------- 2. Which Page ----------
-- Hosts of a Page can always post wall drops on it. Its other sellers can once a host allows it (Shared Page > Host tools).
alter table public.stages add column if not exists wall_drops_open boolean not null default false;

create or replace function public.set_wall_drops_open(p_stage uuid, p_open boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_stage_host(p_stage) then raise exception 'Only a host of this Page can change this'; end if;
  update public.stages set wall_drops_open = p_open where id = p_stage;
end $$;

-- The Pages this shop may post on: connected to Facebook, and the shop's owner (or this person) is on them.
create or replace function public.wall_drop_pages(p_shop uuid) returns table (id uuid, name text, allowed boolean, can_reply boolean)
language sql stable security definer set search_path = public as $$
  select st.id, coalesce(st.fb_page_name, st.name), bool_or(sm.role = 'host' or st.wall_drops_open),
         coalesce(bool_or('pages_manage_engagement' = any(t.scopes)), false)
    from public.stages st
    join public.stage_page_tokens t on t.stage_id = st.id
    join public.stage_members sm on sm.stage_id = st.id
   where st.fb_page_id is not null and public.is_shop_member(p_shop)
     and (sm.user_id = auth.uid() or sm.user_id in (select m.user_id from public.shop_members m where m.shop_id = p_shop and m.role = 'owner'))
   group by st.id order by 3 desc, 2;
$$;

-- ---------- 3. Drops and their posts ----------
alter table public.lives add column if not exists kind text not null default 'live';
alter table public.lives drop constraint if exists lives_kind_check;
alter table public.lives add constraint lives_kind_check check (kind in ('live', 'wall'));

create table if not exists public.wall_drops (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  live_id uuid not null unique references public.lives(id) on delete cascade,
  stage_id uuid references public.stages(id) on delete set null,
  title text not null check (length(title) between 1 and 120),
  style text not null check (style in ('each', 'album')),   -- one post per piece, or one post with every piece
  status text not null default 'scheduled' check (status in ('scheduled', 'posting', 'open', 'closed', 'cancelled', 'failed')),
  post_at timestamptz not null default now(),
  close_at timestamptz not null,
  last_read_at timestamptz,
  last_error text,        -- plain words for the seller: posting or reading trouble
  reply_error text,       -- claims are counted, but the Page couldn't answer under a comment
  lock_until timestamptz not null default 'epoch', -- one run at a time, so nothing is ever posted or answered twice
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists wall_drops_shop_idx on public.wall_drops(shop_id, created_at desc);
create index if not exists wall_drops_due_idx on public.wall_drops(post_at) where status in ('scheduled', 'posting', 'open');

create table if not exists public.wall_posts (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  drop_id uuid not null references public.wall_drops(id) on delete cascade,
  live_number text,                              -- the piece (none on a post with every piece)
  sort int not null default 0,
  message text not null check (length(message) between 1 and 5000),
  photos jsonb not null default '[]'::jsonb,     -- [{path, live_number}] in the private item-photos bucket
  status text not null default 'waiting' check (status in ('waiting', 'posting', 'posted', 'failed', 'removed')),
  fb_post_id text,
  fb_photos jsonb not null default '{}'::jsonb,  -- {facebook photo id: live_number}: shoppers comment on single photos too
  permalink text,
  error text,
  posted_at timestamptz,
  sold_out_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists wall_posts_drop_idx on public.wall_posts(drop_id, sort);

alter table public.wall_drops enable row level security;
alter table public.wall_posts enable row level security;
-- Read only for the shop's team. Everything is changed through the functions below, which check the Page and the add-on.
do $$ declare t text; begin
  foreach t in array array['wall_drops', 'wall_posts'] loop
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.is_shop_member(shop_id) and public.shop_can(shop_id, ''inventory''))', t || '_read', t);
  end loop;
end $$;

-- What the wall-drops function touches (this project gives service_role nothing by default).
grant usage on schema public to service_role;
grant select on public.shops, public.lives, public.live_items, public.stages, public.stage_page_tokens to service_role;
grant select, insert, update on public.live_claims, public.fb_registrations to service_role;

-- p = { title, style, stage_id, post_at?, days, items: [{ variant_id, qty, price, message? }], message? }
create or replace function public.create_wall_drop(p_shop uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_live uuid; v_drop uuid; v_style text := p->>'style'; v_stage uuid := (p->>'stage_id')::uuid; v_title text := left(trim(coalesce(p->>'title', '')), 120);
  v_at timestamptz := greatest(coalesce((p->>'post_at')::timestamptz, now()), now()); v_days int := coalesce((p->>'days')::int, 3);
  e jsonb; v public.variants; v_n int := 0; v_free int; v_price numeric; v_photos jsonb; v_all jsonb := '[]'::jsonb; v_count int;
begin
  if not public.is_shop_member(p_shop) then raise exception 'That is a different shop.'; end if;
  if not public.shop_has_addon(p_shop, 'wall_drops') then raise exception 'Wall drops is an add-on. See Plans to add it to your shop.'; end if;
  if not exists (select 1 from public.wall_drop_pages(p_shop) w where w.id = v_stage and w.allowed) then
    raise exception 'This shop can''t post wall drops on that Page. Ask the Page''s host to allow it.';
  end if;
  if v_title = '' then raise exception 'Give your wall drop a name.'; end if;
  if v_style is null or v_style not in ('each', 'album') then raise exception 'Pick one post per piece, or one post with every piece.'; end if;
  if v_days not between 1 and 7 then raise exception 'A wall drop can take claims for 1 to 7 days.'; end if;
  if v_at > now() + interval '60 days' then raise exception 'Pick a time in the next 60 days.'; end if;
  v_count := case when jsonb_typeof(p->'items') = 'array' then jsonb_array_length(p->'items') else 0 end;
  if v_count not between 1 and 30 then raise exception 'Pick 1 to 30 pieces for one wall drop.'; end if;

  insert into public.lives(shop_id, title, starts_at, duration_min, status, kind) values (p_shop, v_title, v_at, v_days * 1440, 'done', 'wall') returning id into v_live;
  insert into public.wall_drops(shop_id, live_id, stage_id, title, style, post_at, close_at, created_by)
    values (p_shop, v_live, v_stage, v_title, v_style, v_at, v_at + make_interval(days => v_days), auth.uid()) returning id into v_drop;

  for e in select * from jsonb_array_elements(p->'items') loop
    select * into v from public.variants where id = (e->>'variant_id')::uuid and shop_id = p_shop;
    if not found then raise exception 'One of those pieces isn''t in your stock any more.'; end if;
    if v.live_number = '0100' then raise exception 'Free items (Live # 100) can''t go in a wall drop.'; end if;
    v_price := round((e->>'price')::numeric, 2);
    if v_price is null or v_price <= 0 then raise exception '#% needs a price.', v.live_number; end if;
    insert into public.live_items(shop_id, live_id, variant_id, qty, sale_price, sort)
      values (p_shop, v_live, v.id, greatest(1, coalesce((e->>'qty')::int, 1)), v_price, v_n);
    select a.available into v_free from public.live_available(v_live) a where a.variant_id = v.id;
    if coalesce(v_free, 0) < greatest(1, coalesce((e->>'qty')::int, 1)) then
      raise exception '#% has only % free to sell right now. The rest are promised to other orders or claims.', v.live_number, coalesce(v_free, 0);
    end if;
    -- This variation's own photo first, then the product's. Up to 4 on its own post, 1 in a post with every piece.
    select coalesce(jsonb_agg(jsonb_build_object('path', x.path, 'live_number', v.live_number) order by x.ord, x.sort), '[]'::jsonb) into v_photos from (
      select ph.path, ph.sort, case when ph.variant_id = v.id then 0 else 1 end as ord from public.item_photos ph
       where ph.item_id = v.item_id and (ph.variant_id is null or ph.variant_id = v.id)
       order by 3, 2 limit case when v_style = 'each' then 4 else 1 end) x;
    if v_style = 'each' then
      insert into public.wall_posts(shop_id, drop_id, live_number, sort, message, photos)
        values (p_shop, v_drop, v.live_number, v_n, trim(coalesce(e->>'message', '')), v_photos);
    else v_all := v_all || v_photos; end if;
    v_n := v_n + 1;
  end loop;
  if v_style = 'album' then
    insert into public.wall_posts(shop_id, drop_id, sort, message, photos) values (p_shop, v_drop, 0, trim(coalesce(p->>'message', '')), v_all);
  end if;
  return v_drop;
end $$;

-- 'cancel' a scheduled drop, 'close' an open one (no new claims), 'reopen' it for a day, or 'retry' posts that didn't go up.
create or replace function public.wall_drop_action(p_drop uuid, p_action text) returns void
language plpgsql security definer set search_path = public as $$
declare d public.wall_drops;
begin
  select * into d from public.wall_drops where id = p_drop for update;
  if not found or not public.is_shop_member(d.shop_id) then raise exception 'That wall drop was not found.'; end if;
  if p_action in ('reopen', 'retry') and not public.shop_has_addon(d.shop_id, 'wall_drops') then raise exception 'Wall drops is an add-on. See Plans to add it to your shop.'; end if;
  if p_action = 'cancel' and d.status = 'scheduled' then
    update public.wall_drops set status = 'cancelled' where id = d.id;
  elsif p_action = 'close' and d.status = 'open' then
    update public.wall_drops set status = 'closed', close_at = least(close_at, now()) where id = d.id;
  elsif p_action = 'reopen' and d.status = 'closed' then
    update public.wall_drops set status = 'open', close_at = now() + interval '1 day' where id = d.id;
  elsif p_action = 'retry' and d.status in ('open', 'failed') and exists (select 1 from public.wall_posts where drop_id = d.id and status = 'failed') then
    update public.wall_posts set status = 'waiting', error = null, updated_at = now() where drop_id = d.id and status = 'failed';
    update public.wall_drops set status = 'posting', last_error = null, close_at = greatest(close_at, now() + interval '1 day') where id = d.id;
  else raise exception 'This wall drop has already moved on. Refresh the page.'; end if;
end $$;

-- ---------- 4. How many can really be sold ----------
-- For each piece on this wall drop: what was listed, but never more than what's on the shelf after pieces owed to other
-- orders and pieces claimed on other wall drops and lives. Pieces this drop already packed still count: they sold here.
create or replace function public.live_available(p_live uuid) returns table (variant_id uuid, live_number text, available int)
language plpgsql stable security definer set search_path = public as $$
declare v_shop uuid; v_role text := coalesce(nullif(current_setting('request.jwt.claims', true), '')::json->>'role', '');
begin
  select l.shop_id into v_shop from public.lives l where l.id = p_live;
  if v_shop is null or not (v_role = 'service_role' or public.is_shop_member(v_shop)) then return; end if;
  return query
  with mine as (select li.variant_id vid, li.qty from public.live_items li where li.live_id = p_live),
  shelf as (select u.variant_id vid, count(*)::int n from public.units u join mine m on m.vid = u.variant_id where u.status = 'in_stock' group by 1),
  owed as (
    select ol.variant_id vid, sum(greatest(0, ol.qty - ol.picked - ol.short))::int n from public.order_lines ol
      join mine m on m.vid = ol.variant_id join public.orders o on o.id = ol.order_id
     where o.status in ('open', 'picking') and o.live_id is distinct from p_live group by 1),
  boxed as (
    select ol.variant_id vid, sum(ol.picked)::int n from public.order_lines ol
      join mine m on m.vid = ol.variant_id join public.orders o on o.id = ol.order_id
     where o.status <> 'cancelled' and o.live_id = p_live group by 1),
  -- Claims elsewhere that aren't on an order yet. People waiting in line there don't hold a piece here.
  held as (
    select h.vid, sum(h.n)::int n from (
      select c.variant_id vid, greatest(0, least(sum(c.qty), coalesce(max(li.qty), sum(c.qty))) - coalesce(sum(c.qty) filter (where c.order_id is not null), 0)) n
        from public.live_claims c join mine m on m.vid = c.variant_id
        left join public.live_items li on li.live_id = c.live_id and li.variant_id = c.variant_id
        left join public.wall_drops w on w.live_id = c.live_id
       where c.live_id <> p_live and c.state = 'active' and c.source <> 'practice'
         and (c.commented_at > now() - interval '3 days' or w.status = 'open')
       group by c.live_id, c.variant_id) h group by 1)
  select v.id, v.live_number::text, greatest(0, least(m.qty, coalesce(s.n, 0) - coalesce(o.n, 0) + coalesce(b.n, 0) - coalesce(h.n, 0)))::int
    from mine m join public.variants v on v.id = m.vid
    left join shelf s on s.vid = v.id left join owed o on o.vid = v.id left join boxed b on b.vid = v.id left join held h on h.vid = v.id;
end $$;

-- The other way round, for the comment bot on a live: pieces claimed on my shop's wall drops that aren't on an order yet.
create or replace function public.wall_held() returns table (variant_id uuid, held int)
language sql stable security definer set search_path = public as $$
  select x.vid, sum(x.n)::int from (
    select c.variant_id vid, greatest(0, least(sum(c.qty), coalesce(max(li.qty), 0)) - coalesce(sum(c.qty) filter (where c.order_id is not null), 0)) n
      from public.live_claims c join public.wall_drops w on w.live_id = c.live_id
      left join public.live_items li on li.live_id = c.live_id and li.variant_id = c.variant_id
     where public.is_shop_member(w.shop_id) and c.state = 'active' and c.variant_id is not null
       and (w.status = 'open' or c.commented_at > now() - interval '3 days')
     group by c.live_id, c.variant_id) x
   group by 1 having sum(x.n) > 0
$$;

-- The website, as in 056, plus: claims on a wall drop hold their pieces for as long as it's open, not only 3 days.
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
       and (c.commented_at > now() - interval '3 days'
            or exists (select 1 from public.wall_drops w where w.live_id = c.live_id and w.status = 'open')) group by 1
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

-- ---------- 5. Who may call what ----------
revoke all on function public.my_addon(uuid, text), public.set_shop_addon(text, text, boolean), public.set_wall_drops_open(uuid, boolean),
  public.wall_drop_pages(uuid), public.create_wall_drop(uuid, jsonb), public.wall_drop_action(uuid, text), public.live_available(uuid), public.wall_held() from public, anon;
grant execute on function public.my_addon(uuid, text), public.set_shop_addon(text, text, boolean), public.set_wall_drops_open(uuid, boolean),
  public.wall_drop_pages(uuid), public.create_wall_drop(uuid, jsonb), public.wall_drop_action(uuid, text), public.live_available(uuid), public.wall_held() to authenticated;
grant execute on function public.live_available(uuid) to service_role;

do $$ begin alter publication supabase_realtime add table public.wall_drops; exception when others then null; end $$;
do $$ begin alter publication supabase_realtime add table public.wall_posts; exception when others then null; end $$;

-- ---------- 6. Every minute: post what's due and read the comments ----------
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.unschedule('wall-drops') where exists (select 1 from cron.job where jobname = 'wall-drops');
select cron.schedule(
  'wall-drops',
  '* * * * *',
  $$ select net.http_post(
       url := 'https://wmtqtprbgogeyjpaoauv.supabase.co/functions/v1/wall-drops',
       headers := '{"Content-Type": "application/json"}'::jsonb,
       body := '{}'::jsonb,
       timeout_milliseconds := 60000
     ) $$
);

notify pgrst, 'reload schema';

-- Check: nothing yet is fine.
select count(*) as wall_drops from public.wall_drops;
