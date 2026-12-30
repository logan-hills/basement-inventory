-- 058: Wall drops, for the owner's own sign-in only (Logan, 2026-12-29).
-- Run once in Supabase: SQL Editor -> New query -> paste all of this -> Run. Safe to run twice.
-- Needs 010, 018, 031, 032, 054, 055 and 056 first. Deploy the wall-drops Edge Function (Verify JWT OFF) before this,
-- because the last step starts its timer. BEFORE YOU RUN IT: put the owner's sign-in email in step 1, in the SQL editor
-- only (this file is public, so the email never goes in here). Nobody's plan, stock or claims change when you run it.
--
-- A wall drop is a regular post on the shared Facebook Page (not a live): the piece, its Live # and its price.
-- Shoppers claim in the comments (SOLD 4821) and the wall-drops function reads them around the clock.
-- Each drop keeps its claims on its own row in `lives` with status 'wall', so claims, the waiting line, orders and
-- Pick and pack work exactly as they do for a live. Calendars and planners never show those rows.

-- ---------- 1. Who has wall drops ----------
-- Only the people in this list see the page or can post. Nobody can add themselves: it's filled in here, by hand.
create table if not exists public.wall_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.wall_users enable row level security;
revoke all on public.wall_users from anon, authenticated;
grant all on public.wall_users to service_role;

insert into public.wall_users(user_id)
  select id from auth.users where lower(email) = lower('OWNER_SIGN_IN_EMAIL')
  on conflict do nothing;
do $$ begin
  if not exists (select 1 from public.wall_users) then
    raise exception 'Put the owner''s sign-in email in step 1 first. Nothing was changed.';
  end if;
end $$;

create or replace function public.has_wall_drops() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.wall_users w where w.user_id = auth.uid())
$$;
revoke execute on function public.has_wall_drops() from public, anon;
grant execute on function public.has_wall_drops() to authenticated;

-- ---------- 2. The drops ----------
alter table public.lives drop constraint if exists lives_status_check;
alter table public.lives add constraint lives_status_check check (status in ('planned', 'done', 'cancelled', 'wall'));

create table if not exists public.wall_drops (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  live_id uuid not null unique references public.lives(id) on delete cascade,
  stage_id uuid not null references public.stages(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  title text not null check (length(title) between 1 and 80),
  intro text not null default '',                                   -- the seller's own message, offered again on the next drop
  mode text not null check (mode in ('each', 'together')),          -- one post per piece, or one post for all
  how text not null default 'app' check (how in ('app', 'self')),   -- NovaScan posts it, or the host posts it by hand
  -- posting -> open -> closed. removed = taken down.
  status text not null default 'posting' check (status in ('posting', 'open', 'closed', 'removed')),
  ends_at timestamptz not null,
  closed_at timestamptz,
  next_check_at timestamptz not null default now(),                 -- also the timer's lock: whoever moves it forward does the work
  last_checked_at timestamptz,
  last_error text,
  created_at timestamptz not null default now()
);
create index if not exists wall_drops_shop_idx on public.wall_drops(shop_id, created_at desc);
create index if not exists wall_drops_due_idx on public.wall_drops(next_check_at) where status <> 'removed';

create table if not exists public.wall_posts (
  id uuid primary key default gen_random_uuid(),
  drop_id uuid not null references public.wall_drops(id) on delete cascade,
  shop_id uuid not null references public.shops(id) on delete cascade,
  sort int not null default 0,
  live_numbers text[] not null,
  variant_ids uuid[] not null,               -- same order as live_numbers, so a renumbered piece is still found
  message text not null,
  photos jsonb not null default '[]',        -- [{ path, live_number, caption }] in the private item-photos bucket
  fb_post_id text unique,
  fb_photos jsonb not null default '[]',     -- [{ id, live_number }]: shoppers also comment on a single photo of the post
  permalink text,
  -- sending = Facebook was asked; if that never finished we don't ask twice, so a piece is never posted double.
  status text not null default 'waiting' check (status in ('waiting', 'sending', 'posted', 'failed', 'removed')),
  error text,
  read_to timestamptz,                       -- newest comment read so far
  posted_at timestamptz
);
create index if not exists wall_posts_drop_idx on public.wall_posts(drop_id, sort);

create table if not exists public.wall_comments (
  comment_id text primary key,
  drop_id uuid not null references public.wall_drops(id) on delete cascade,
  shop_id uuid not null references public.shops(id) on delete cascade,
  post_id uuid not null references public.wall_posts(id) on delete cascade,
  only_number text,                          -- the comment is on one piece's own post or photo
  from_id text, from_name text,
  text text not null,
  at timestamptz not null,
  permalink text,
  handled boolean not null default false,
  kind text not null default 'none' check (kind in ('none', 'claim', 'cancel')),
  note text
);
create index if not exists wall_comments_drop_idx on public.wall_comments(drop_id, at desc);

-- Only the owner reads them, and only for their own shop. Only the wall-drops function writes them.
do $$ declare t text; begin
  foreach t in array array['wall_drops', 'wall_posts', 'wall_comments'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.is_shop_member(shop_id) and public.has_wall_drops())', t || '_read', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    begin execute format('alter publication supabase_realtime add table public.%I', t); exception when others then null; end;
  end loop;
end $$;
grant select, insert, update, delete on public.lives, public.live_items, public.live_claims to service_role;

-- ---------- 3. One piece, one buyer, wherever they claimed it ----------
-- A drop stays up for days, so the same piece can be claimed on the wall and on a live. Every claim not on an order yet
-- is put in one line by comment time, and this says how many pieces of each variation were won somewhere OTHER than p_live.
-- A live only looks at wall drops (lives keep counting each other as before); a wall drop looks at everything.
create or replace function public.wall_active(p_live uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.wall_drops w where w.live_id = p_live and w.status <> 'removed'
                   and coalesce(w.closed_at, w.ends_at) > now() - interval '3 days')
$$;
revoke execute on function public.wall_active(uuid) from public, anon, authenticated;
grant execute on function public.wall_active(uuid) to service_role;

create or replace function public.claims_elsewhere(p_live uuid)
returns table (variant_id uuid, held int)
language sql stable security definer set search_path = public as $$
  with me as (
    select l.id, l.shop_id, l.status = 'wall' as wall from public.lives l
     where l.id = p_live
  ), c as (
    select c.id, c.live_id, c.variant_id, c.qty, c.commented_at, c.created_at, li.qty as listed
      from me join public.live_claims c on c.shop_id = me.shop_id
      join public.lives l on l.id = c.live_id
      left join public.live_items li on li.live_id = c.live_id and li.variant_id = c.variant_id
     where c.state = 'active' and c.order_id is null and c.source <> 'practice' and c.variant_id is not null
       and (c.live_id = p_live or public.wall_active(c.live_id)
            or (me.wall and l.status <> 'wall' and c.commented_at > now() - interval '3 days'))
  ), own as ( -- what each claim could win inside its own live or drop
    select c.*, greatest(0, least(c.qty, coalesce(c.listed, 1000000)
             - coalesce(sum(c.qty) over (partition by c.live_id, c.variant_id order by c.commented_at, c.created_at, c.id
                                         rows between unbounded preceding and 1 preceding), 0)))::int as can_win
      from c
  ), stock as (
    select v.variant_id, (select count(*) from public.units u where u.variant_id = v.variant_id and u.status = 'in_stock')
         - coalesce((select sum(greatest(0, ol.qty - ol.picked - ol.short)) from public.order_lines ol join public.orders o on o.id = ol.order_id
                      where ol.variant_id = v.variant_id and o.status in ('open', 'picking')), 0) as n
      from (select distinct variant_id from c) v
  ), won as (
    select o.live_id, o.variant_id, greatest(0, least(o.can_win, s.n
             - coalesce(sum(o.can_win) over (partition by o.variant_id order by o.commented_at, o.created_at, o.id
                                             rows between unbounded preceding and 1 preceding), 0)))::int as n
      from own o join stock s on s.variant_id = o.variant_id
  )
  select w.variant_id, sum(w.n)::int from won w where w.live_id <> p_live group by 1 having sum(w.n) > 0
$$;
revoke execute on function public.claims_elsewhere(uuid) from public, anon, authenticated;
grant execute on function public.claims_elsewhere(uuid) to service_role;
-- The same, for the app: only for a live or drop of your own shop.
create or replace function public.held_elsewhere(p_live uuid)
returns table (variant_id uuid, held int)
language sql stable security definer set search_path = public as $$
  select h.variant_id, h.held from public.claims_elsewhere(p_live) h
   where exists (select 1 from public.lives l where l.id = p_live and public.is_shop_member(l.shop_id))
$$;
revoke execute on function public.held_elsewhere(uuid) from public, anon;
grant execute on function public.held_elsewhere(uuid) to authenticated;

-- What a drop can still sell, counted the same way the app counts a live (src/lib/liveStock.ts).
create or replace function public.wall_stock(p_live uuid)
returns table (live_number text, variant_id uuid, name text, available int)
language sql stable security definer set search_path = public as $$
  select v.live_number, v.id, i.name,
    greatest(0, least(li.qty,
      (select count(*) from public.units u where u.variant_id = v.id and u.status = 'in_stock')
      - coalesce((select sum(greatest(0, ol.qty - ol.picked - ol.short)) from public.order_lines ol join public.orders o on o.id = ol.order_id
                   where ol.variant_id = v.id and o.status in ('open', 'picking') and o.live_id is distinct from p_live), 0)
      + coalesce((select sum(ol.picked) from public.order_lines ol join public.orders o on o.id = ol.order_id
                   where ol.variant_id = v.id and o.status <> 'cancelled' and o.live_id = p_live), 0)
      - coalesce((select h.held from public.claims_elsewhere(p_live) h where h.variant_id = v.id), 0)))::int
  from public.live_items li join public.variants v on v.id = li.variant_id join public.items i on i.id = v.item_id
  where li.live_id = p_live
$$;
revoke execute on function public.wall_stock(uuid) from public, anon, authenticated;
grant execute on function public.wall_stock(uuid) to service_role;

-- free_to_sell as in 056, plus: a claim on a wall drop holds its piece for as long as the drop is up (and 3 days after).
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
       and (c.commented_at > now() - interval '3 days' or public.wall_active(c.live_id)) group by 1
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

notify pgrst, 'reload schema';

-- ---------- 4. The timer: once a minute, finish posting and read new comments ----------
-- Nothing is sent while no drop is due, so it costs the database next to nothing. The function only does what is due, so it needs no secret (same as live-slots-tick in 011).
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.unschedule('wall-drops-tick') where exists (select 1 from cron.job where jobname = 'wall-drops-tick');
select cron.schedule('wall-drops-tick', '* * * * *', $$ select net.http_post(
  url := 'https://wmtqtprbgogeyjpaoauv.supabase.co/functions/v1/wall-drops',
  headers := '{"Content-Type": "application/json"}'::jsonb,
  body := '{"action":"tick"}'::jsonb,
  timeout_milliseconds := 50000)
  where exists (select 1 from public.wall_drops where next_check_at <= now()
    and (status in ('posting', 'open') or (status = 'closed' and closed_at > now() - interval '3 days'))) $$);

-- Check: the timer is there, and how many people have wall drops (it should be 1).
select jobname, schedule, active, (select count(*) from public.wall_users) as people from cron.job where jobname = 'wall-drops-tick';
