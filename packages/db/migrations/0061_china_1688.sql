-- 1688 (Chinese wholesale) as a scanner source: searches read in the owner's own logged-in Chrome, used to match
-- supplier offers to Opportunities. Login and slider checks are handed to the owner, never solved by the scanner.
alter table scan_request drop constraint scan_request_marketplace_check;
alter table scan_request add constraint scan_request_marketplace_check check (marketplace = any (array['allegro','amazon','aliexpress','meta_ads','google_ads','google_search','tiktok','tiktok_ads','forums','ceneo','bing_ads','google_trends','listing','ad_detail','landing','china_1688']));
alter table market_snapshot drop constraint market_snapshot_marketplace_check;
alter table market_snapshot add constraint market_snapshot_marketplace_check check (marketplace = any (array['allegro','amazon','aliexpress','meta_ads','google_ads','google_search','tiktok','tiktok_ads','forums','ceneo','bing_ads','china_1688']));
