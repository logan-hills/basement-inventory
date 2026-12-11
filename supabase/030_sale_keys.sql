-- Re-uploading the same live's sales sheet never adds a sale twice.
-- Each line made from a sales sheet remembers which sheet row it came from (buyer + Live # + claim time),
-- so uploading the full Loyal Shops export again (and again) only adds the rows that are truly new,
-- even if those pieces were already picked, packed or shipped.
-- The app works without this (it falls back to counting by buyer, Live # and quantity for that live date).
-- Safe to run more than once. Run in Supabase: SQL Editor -> New query -> paste all -> Run.
alter table public.order_lines add column if not exists sale_key text;
create index if not exists order_lines_sale_key_idx on public.order_lines(shop_id, sale_key) where sale_key is not null;
notify pgrst, 'reload schema';
