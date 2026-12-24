-- The browser scanner also reads public ad and trend pages: Meta Ad Library (active ads per keyword in Poland),
-- Google Ads Transparency Center (ads per competitor domain in Poland) and TikTok Creative Center (trending hashtags in Poland).
alter table scan_request drop constraint if exists scan_request_marketplace_check;
alter table scan_request add constraint scan_request_marketplace_check check (marketplace in ('allegro','amazon','aliexpress','meta_ads','google_ads','tiktok'));
alter table market_snapshot drop constraint if exists market_snapshot_marketplace_check;
alter table market_snapshot add constraint market_snapshot_marketplace_check check (marketplace in ('allegro','amazon','aliexpress','meta_ads','google_ads','tiktok'));
alter table market_snapshot alter column offer_total type bigint;
alter table trend_signals drop constraint if exists trend_signals_source_check;
alter table trend_signals add constraint trend_signals_source_check
  check (source in ('google_keywords','google_trends','news_pl','allegro_market','amazon_pl','aliexpress','meta_ad_library','tiktok_trends','tiktok_own_ads','wikipedia_views','youtube'));
