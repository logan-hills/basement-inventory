-- 033: Orientation sign-up and Logan's private free-orientation code (Logan, 2026-12-11).
--
-- Orientation (2 hours with a real person) is optional but highly recommended. It costs a one-time $99.
-- Dynamic Dazzle sellers get a private code that makes it free. Outside sellers can't get the code.
-- Only Logan regulates the code: only the platform owner's account can see it, change it or turn it off.
-- Nobody, not even a host, can read the code from a table: every access goes through the functions below.
--
-- After running this file, set the platform owner ONCE in the SQL editor (never commit the email here):
--   insert into public.platform_owner (user_id) select id from auth.users where email = '<Logan''s sign-in email>';

-- Who regulates platform-wide settings. Only the SQL editor (postgres) can add or remove a row.
create table if not exists public.platform_owner (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.platform_owner enable row level security;
revoke all on public.platform_owner from anon, authenticated;

create or replace function public.is_platform_owner()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.platform_owner where user_id = auth.uid())
$$;
revoke execute on function public.is_platform_owner() from public, anon;
grant execute on function public.is_platform_owner() to authenticated;

-- The one free-orientation code. No grants: it is only reachable through the functions below.
create table if not exists public.orientation_code (
  id int primary key default 1 check (id = 1),
  code text check (code is null or length(code) between 6 and 40),
  active boolean not null default false,
  uses int not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.orientation_code enable row level security;
revoke all on public.orientation_code from anon, authenticated;
insert into public.orientation_code (id) values (1) on conflict (id) do nothing;

-- Wrong-code tries, so nobody can guess the code by trying thousands of times.
create table if not exists public.orientation_code_tries (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  tried_at timestamptz not null default now()
);
alter table public.orientation_code_tries enable row level security;
revoke all on public.orientation_code_tries from anon, authenticated;

-- Logan only: see the code, how many sellers used it, and whether it's on.
create or replace function public.get_orientation_code()
returns table (code text, active boolean, uses int, updated_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_platform_owner() then raise exception 'Only the platform owner can see this code' using errcode = '42501'; end if;
  return query select c.code, c.active, c.uses, c.updated_at from public.orientation_code c where c.id = 1;
end $$;

-- Logan only: set a new code (resets the count) and/or turn it on or off.
create or replace function public.set_orientation_code(p_code text, p_active boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v text := nullif(upper(regexp_replace(coalesce(p_code, ''), '\s', '', 'g')), '');
begin
  if not public.is_platform_owner() then raise exception 'Only the platform owner can change this code' using errcode = '42501'; end if;
  if v is not null and length(v) < 6 then raise exception 'Use at least 6 letters or numbers'; end if;
  update public.orientation_code
     set code = coalesce(v, code),
         uses = case when v is not null and v is distinct from code then 0 else uses end,
         active = p_active and coalesce(v, code) is not null,
         updated_at = now()
   where id = 1;
end $$;

-- Requests to the Host desk (same as 022_founder_host_desk_and_requests.sql; the live database never got that
-- table, so it's made here if it's missing). Orientation sign-ups land there with the coaching requests.
create table if not exists public.host_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  shop_id uuid,
  shop_name text check (shop_name is null or length(shop_name) <= 120),
  kind text not null check (kind in ('coaching', 'queen', 'orientation')),
  name text not null check (length(name) between 1 and 120),
  email text check (email is null or length(email) <= 200),
  phone text check (phone is null or length(phone) <= 40),
  best_time text check (best_time is null or best_time in ('Daytime', 'Evening')),
  hours numeric(4,2) check (hours is null or (hours > 0 and hours <= 8)),
  topics text check (topics is null or length(topics) <= 500),
  details text not null check (length(details) between 1 and 4000),
  status text not null default 'new' check (status in ('new', 'handled')),
  created_at timestamptz not null default now(),
  handled_at timestamptz
);
create index if not exists host_requests_created on public.host_requests (created_at desc);
alter table public.host_requests enable row level security;
revoke all on public.host_requests from anon;
grant select, insert, update, delete on public.host_requests to authenticated;
grant all on public.host_requests to service_role;

-- A seller sends her own requests and can see them; only she can't mark them handled.
drop policy if exists host_requests_own_insert on public.host_requests;
create policy host_requests_own_insert on public.host_requests for insert to authenticated
  with check (user_id = auth.uid() and status = 'new');
drop policy if exists host_requests_read on public.host_requests;
create policy host_requests_read on public.host_requests for select to authenticated
  using (user_id = auth.uid() or public.is_any_host());
drop policy if exists host_requests_host_update on public.host_requests;
create policy host_requests_host_update on public.host_requests for update to authenticated
  using (public.is_any_host()) with check (public.is_any_host());
drop policy if exists host_requests_host_delete on public.host_requests;
create policy host_requests_host_delete on public.host_requests for delete to authenticated
  using (public.is_any_host());

-- host_requests learns a new kind: orientation sign-ups land on the Host desk with the coaching requests.
alter table public.host_requests drop constraint if exists host_requests_kind_check;
alter table public.host_requests add constraint host_requests_kind_check check (kind in ('coaching', 'queen', 'orientation'));

-- A seller signs up for orientation. With the right code it's free; without one she pays $99.
-- Returns 'free' or 'paid' (signed up), or 'wrong_code' / 'too_many_tries' (nothing sent). 5 wrong tries a day locks it.
create or replace function public.request_orientation(p_name text, p_email text, p_phone text, p_best_time text, p_code text)
returns text language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  v text := nullif(upper(regexp_replace(coalesce(p_code, ''), '\s', '', 'g')), '');
  c public.orientation_code;
  sid uuid; sname text; free boolean := false;
begin
  if me is null then raise exception 'Please sign in first' using errcode = '42501'; end if;
  if v is not null then
    if (select count(*) from public.orientation_code_tries where user_id = me and tried_at > now() - interval '1 day') >= 5 then
      return 'too_many_tries';
    end if;
    select * into c from public.orientation_code where id = 1;
    if c.active and c.code is not null and v = c.code then
      free := true;
      update public.orientation_code set uses = uses + 1 where id = 1;
    else
      insert into public.orientation_code_tries (user_id) values (me);
      return 'wrong_code'; -- returned, not raised, so the try is saved
    end if;
  end if;
  select s.id, s.name into sid, sname from public.shop_members m join public.shops s on s.id = m.shop_id
   where m.user_id = me order by (m.role = 'owner') desc, m.created_at limit 1;
  insert into public.host_requests (user_id, shop_id, shop_name, kind, name, email, phone, best_time, topics, details)
  values (me, sid, sname, 'orientation', left(coalesce(nullif(trim(p_name), ''), 'Seller'), 120), left(nullif(trim(p_email), ''), 200),
          left(nullif(trim(p_phone), ''), 40), case when p_best_time in ('Daytime', 'Evening') then p_best_time end,
          case when free then 'FREE with code' else 'Paying $99' end,
          case when free then 'Orientation sign-up. FREE with the Dynamic Dazzle code.' else 'Orientation sign-up. Paying the one-time $99.' end);
  return case when free then 'free' else 'paid' end;
end $$;

revoke execute on function public.get_orientation_code() from public, anon;
revoke execute on function public.set_orientation_code(text, boolean) from public, anon;
revoke execute on function public.request_orientation(text, text, text, text, text) from public, anon;
grant execute on function public.get_orientation_code() to authenticated;
grant execute on function public.set_orientation_code(text, boolean) to authenticated;
grant execute on function public.request_orientation(text, text, text, text, text) to authenticated;

notify pgrst, 'reload schema';
