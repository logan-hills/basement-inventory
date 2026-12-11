-- Customers get a first name and a last name, so box labels and shipping labels read right.
-- "name" stays as the full name (first + last) so everything that already reads it keeps working.
-- Run once in the Supabase SQL editor. Safe to run again.
alter table public.customers add column if not exists first_name text;
alter table public.customers add column if not exists last_name text;

-- Fill them in for customers you already have: first word = first name, the rest = last name.
update public.customers
set first_name = split_part(trim(name), ' ', 1),
    last_name  = nullif(trim(substr(trim(name), length(split_part(trim(name), ' ', 1)) + 1)), '')
where first_name is null and coalesce(trim(name), '') <> '';
