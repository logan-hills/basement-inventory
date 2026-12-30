-- 057: A record of every giveaway draw (2026-12-30).
--
-- When a live giveaway picks a winner, the app writes down the prize, how many people were in, their names as shown on
-- the live, who won and when. If a viewer ever says a giveaway wasn't fair, there is a record to look at (see section 6
-- of our Terms). Rows can only be added, by the signed-in seller, for their own shop. Nobody can change or delete one
-- from the app; deleting the account deletes them. The giveaway tools work without this; only the record waits for it.
-- Run once in Supabase: SQL Editor -> New query -> paste all -> Run. Safe to run twice.
create table if not exists public.giveaway_draws (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  shop_id uuid references public.shops(id) on delete cascade,
  draw jsonb not null,
  drawn_at timestamptz not null default now()
);
create index if not exists giveaway_draws_shop_idx on public.giveaway_draws(shop_id, drawn_at desc);
alter table public.giveaway_draws enable row level security;
drop policy if exists giveaway_draws_mine on public.giveaway_draws;
create policy giveaway_draws_mine on public.giveaway_draws for select to authenticated
  using (user_id = auth.uid() or (shop_id is not null and public.is_shop_member(shop_id)));
revoke all on public.giveaway_draws from anon, authenticated;
grant select on public.giveaway_draws to authenticated;
grant all on public.giveaway_draws to service_role;

create or replace function public.log_giveaway_draw(p_shop uuid, p_draw jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Please sign in'; end if;
  if p_shop is not null and not public.is_shop_member(p_shop) then raise exception 'You can only save your own shop''s giveaways'; end if;
  if p_draw is null or pg_column_size(p_draw) > 200000 then raise exception 'That giveaway is too big to save'; end if;
  insert into public.giveaway_draws(user_id, shop_id, draw) values (auth.uid(), p_shop, p_draw);
end $$;
revoke execute on function public.log_giveaway_draw(uuid, jsonb) from public, anon;
grant execute on function public.log_giveaway_draw(uuid, jsonb) to authenticated;
notify pgrst, 'reload schema';
