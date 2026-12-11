-- Free items share Live # 100.
-- Every free item gets Live # 100 (stored as 0100) and a $0 price. Many products can share 100;
-- every other Live # stays one-per-variation, as before. Free tags count up across the shop
-- (0100-001, 0100-002…), so each piece still has its own tag.
-- Safe to run more than once. Run in Supabase: SQL Editor -> New query -> paste all -> Run.

-- 1. Drop the old "one product per Live #" rule…
do $$
declare c text;
begin
  for c in
    select con.conname from pg_constraint con
    where con.conrelid = 'public.variants'::regclass and con.contype = 'u'
      and (select array_agg(att.attname::text order by att.attname) from pg_attribute att
           where att.attrelid = con.conrelid and att.attnum = any(con.conkey)) = array['live_number','shop_id']
  loop
    execute format('alter table public.variants drop constraint %I', c);
  end loop;
end $$;

-- …and bring it back for every number except 100.
create unique index if not exists variants_live_number_unique
  on public.variants(shop_id, live_number) where live_number <> '0100';
create index if not exists variants_free_idx on public.variants(shop_id) where live_number = '0100';

-- 2. "Pick for me" never hands out 100.
create or replace function public.assign_live_number() returns trigger
language plpgsql security definer set search_path = public as $$
declare candidate char(4); tries int := 0;
begin
  if new.live_number is not null and new.live_number <> '' then return new; end if;
  loop
    candidate := lpad((floor(random() * 10000))::int::text, 4, '0');
    exit when candidate <> '0100'
      and not exists (select 1 from public.variants where shop_id = new.shop_id and live_number = candidate);
    tries := tries + 1;
    if tries > 20000 then raise exception 'All 10,000 Live Numbers are in use for this shop'; end if;
  end loop;
  new.live_number := candidate;
  return new;
end $$;

-- 3. A paid item that was randomly given 0100 before today moves to a new number, so it isn't mistaken
--    for a free item. Its tags are renamed to match. The list at the end shows any that moved:
--    print new tags for those.
drop table if exists moved_off_100;
create temporary table moved_off_100 (item text, variation text, new_live text);
do $$
declare v record; n char(4);
begin
  for v in select va.id, va.shop_id, va.label, i.name from public.variants va join public.items i on i.id = va.item_id
           where va.live_number = '0100' and coalesce(va.price, 1) > 0
  loop
    loop
      n := lpad((floor(random() * 10000))::int::text, 4, '0');
      exit when n <> '0100' and not exists (select 1 from public.variants where shop_id = v.shop_id and live_number = n);
    end loop;
    update public.variants set live_number = n where id = v.id;
    update public.units set tag_code = n || '-' || split_part(tag_code, '-', 2) where variant_id = v.id;
    insert into moved_off_100 values (v.name, v.label, n);
  end loop;
end $$;
select coalesce((select string_agg(item || ' (' || variation || ') is now #' || new_live, '; ') from moved_off_100),
                'Done. Free items can now share Live # 100.') as result;
