-- Free trend signals: Google Trends (search interest in Poland) and Polish news volume. YouTube already existed.
alter table trend_signals drop constraint if exists trend_signals_source_check;
alter table trend_signals add constraint trend_signals_source_check
  check (source in ('google_keywords','google_trends','news_pl','meta_ad_library','tiktok_own_ads','wikipedia_views','youtube'));
