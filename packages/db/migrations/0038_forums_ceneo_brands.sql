-- Two more scanner sources: "forums" (Google results limited to Elektroda, Wykop and Reddit: what people ask and complain
-- about) and "ceneo" (Ceneo search: lowest price, shops, reviews and how many bought recently). And the brands to watch.
alter table scan_request drop constraint scan_request_marketplace_check;
alter table scan_request add constraint scan_request_marketplace_check check (marketplace in ('allegro','amazon','aliexpress','meta_ads','google_ads','google_search','tiktok','tiktok_ads','forums','ceneo'));
alter table market_snapshot drop constraint market_snapshot_marketplace_check;
alter table market_snapshot add constraint market_snapshot_marketplace_check check (marketplace in ('allegro','amazon','aliexpress','meta_ads','google_ads','google_search','tiktok','tiktok_ads','forums','ceneo'));

-- Your own brand names (2ACE, rimfya …). Each week the scanner looks them up on Allegro, Ceneo and the forums, so you see who
-- else sells under your name and what people say about it. Written by the server; members can read.
create table brand_watch (
  workspace_id uuid not null references workspace on delete cascade,
  brand text not null check (char_length(brand) between 2 and 40),
  created_at timestamptz not null default now(),
  primary key (workspace_id, brand)
);
alter table brand_watch enable row level security;
create policy ws_member_read on brand_watch for select to authenticated using (private.is_member(workspace_id));
