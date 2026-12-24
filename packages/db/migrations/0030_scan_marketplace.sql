-- Scans can target Allegro or Amazon.pl; Amazon feeds its own trend signal.
alter table scan_request add column marketplace text not null default 'allegro' check (marketplace in ('allegro','amazon'));
alter table market_snapshot add column marketplace text not null default 'allegro' check (marketplace in ('allegro','amazon'));
alter table trend_signals drop constraint if exists trend_signals_source_check;
alter table trend_signals add constraint trend_signals_source_check
  check (source in ('google_keywords','google_trends','news_pl','allegro_market','amazon_pl','meta_ad_library','tiktok_own_ads','wikipedia_views','youtube'));
