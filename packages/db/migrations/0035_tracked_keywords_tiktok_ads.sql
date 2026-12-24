-- Keywords you chose to keep an eye on: rescanned and re-checked every week.
alter table keyword_check add column if not exists tracked boolean not null default false;
alter table keyword_check add column if not exists tracked_at timestamptz;
create index if not exists keyword_check_tracked on keyword_check (workspace_id) where tracked;
-- TikTok's public EU ad library (Commercial Content Library) as a scan source.
alter table scan_request drop constraint if exists scan_request_marketplace_check;
alter table scan_request add constraint scan_request_marketplace_check check (marketplace in ('allegro','amazon','aliexpress','meta_ads','google_ads','tiktok','tiktok_ads'));
alter table market_snapshot drop constraint if exists market_snapshot_marketplace_check;
alter table market_snapshot add constraint market_snapshot_marketplace_check check (marketplace in ('allegro','amazon','aliexpress','meta_ads','google_ads','tiktok','tiktok_ads'));
