-- Best sellers → Everything: what sells most in whole categories (not only your keywords), read weekly on the server through
-- Firecrawl. One row per list read (source + category + time), so this week's list can be compared with last week's.
-- Shared by every workspace (the lists are public and the same for everyone); signed-in users read, only the server writes.
create table if not exists market_chart (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('amazon_us_best','amazon_us_new','amazon_de','aliexpress_pl','aliexpress_de')),
  category text not null,
  read_at timestamptz not null default now(),
  items jsonb not null default '[]'::jsonb,
  error text
);
create index if not exists market_chart_source_cat_idx on market_chart (source, category, read_at desc);
alter table market_chart enable row level security;
drop policy if exists signed_in_read on market_chart;
create policy signed_in_read on market_chart for select to authenticated using (true);
