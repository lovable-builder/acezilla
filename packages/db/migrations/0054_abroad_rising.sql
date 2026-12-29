-- Coming from abroad, broad: Google's rising searches per product category in the US and the UK, read daily on the
-- server (no keywords), the same way Trend radar reads the home market. Shared by every workspace; only the server writes.
create table if not exists abroad_rising (
  id bigserial primary key,
  geo text not null check (geo in ('US','GB')),
  category_id int not null,
  term text not null,
  growth int,
  breakout boolean not null default false,
  read_at timestamptz not null default now()
);
create index if not exists abroad_rising_read on abroad_rising (read_at desc);
alter table abroad_rising enable row level security;
drop policy if exists signed_in_read on abroad_rising;
create policy signed_in_read on abroad_rising for select to authenticated using (true);

-- The AI decides per search whether it is a sellable product and gives its own product category (Google's category lists
-- are loose: news, games, recipes and "best X" searches land in any category), as Trend radar does for home.
alter table abroad_rising add column if not exists classified boolean not null default false;
alter table abroad_rising add column if not exists product boolean;
alter table abroad_rising add column if not exists product_category text;
create index if not exists abroad_rising_unclassified on abroad_rising (classified) where not classified;
