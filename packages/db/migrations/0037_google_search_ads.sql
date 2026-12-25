-- Google search ads for a keyword: the scanner reads the sponsored results on google.pl (who bids on the keyword). Each shop
-- found is then looked up on Google Ads Transparency by website.
alter table scan_request drop constraint scan_request_marketplace_check;
alter table scan_request add constraint scan_request_marketplace_check check (marketplace in ('allegro','amazon','aliexpress','meta_ads','google_ads','google_search','tiktok','tiktok_ads'));
alter table market_snapshot drop constraint market_snapshot_marketplace_check;
alter table market_snapshot add constraint market_snapshot_marketplace_check check (marketplace in ('allegro','amazon','aliexpress','meta_ads','google_ads','google_search','tiktok','tiktok_ads'));
