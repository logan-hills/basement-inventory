-- 058: The banner on wall drop photos (Logan, 2026-12-30): Live #, price and what to comment, right on the photo.
-- Run once in Supabase: SQL Editor -> New query -> paste all of this -> Run. Safe to run twice. Needs 057.
--
-- The app draws the banner on a copy of the first photo, saves it in the shop's own photo folder and sends its place
-- as items[].banner. Until this has been run, the app's banner is ignored and the plain photo is posted.
-- Only create_wall_drop changes. No table and no saved drop is touched.

-- p = { title, style, stage_id, post_at?, days, items: [{ variant_id, qty, price, message?, banner? }], message? }
create or replace function public.create_wall_drop(p_shop uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_live uuid; v_drop uuid; v_style text := p->>'style'; v_stage uuid := (p->>'stage_id')::uuid; v_title text := left(trim(coalesce(p->>'title', '')), 120);
  v_at timestamptz := greatest(coalesce((p->>'post_at')::timestamptz, now()), now()); v_days int := coalesce((p->>'days')::int, 3);
  e jsonb; v public.variants; v_n int := 0; v_free int; v_price numeric; v_photos jsonb; v_all jsonb := '[]'::jsonb; v_count int; v_banner text;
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
    -- The app's copy of the first photo, with the Live #, price and claim words on it. It has to be this shop's own file.
    v_banner := e->>'banner';
    if v_banner is not null then
      if v_banner not like p_shop::text || '/wall/%' or v_banner like '%..%' then raise exception 'That photo isn''t from your shop.'; end if;
      v_photos := jsonb_build_array(jsonb_build_object('path', v_banner, 'live_number', v.live_number)) || (v_photos - 0);
    end if;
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

notify pgrst, 'reload schema';

-- Check: should say true.
select pg_get_functiondef('public.create_wall_drop(uuid, jsonb)'::regprocedure) like '%v_banner%' as banner_ready;
