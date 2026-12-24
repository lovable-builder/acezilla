-- AliExpress joins the browser scanner. Its "N sold" figure is a running total of orders, read as its own trend signal.
alter table scan_request drop constraint if exists scan_request_marketplace_check;
alter table scan_request add constraint scan_request_marketplace_check check (marketplace in ('allegro','amazon','aliexpress'));
alter table market_snapshot drop constraint if exists market_snapshot_marketplace_check;
alter table market_snapshot add constraint market_snapshot_marketplace_check check (marketplace in ('allegro','amazon','aliexpress'));
alter table trend_signals drop constraint if exists trend_signals_source_check;
alter table trend_signals add constraint trend_signals_source_check
  check (source in ('google_keywords','google_trends','news_pl','allegro_market','amazon_pl','aliexpress','meta_ad_library','tiktok_own_ads','wikipedia_views','youtube'));
