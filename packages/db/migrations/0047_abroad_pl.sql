-- Coming from abroad: Poland's series for niche keywords you never researched is kept with the abroad reads (geo PL),
-- so reading it no longer creates Market research entries.
alter table abroad_trend drop constraint if exists abroad_trend_geo_check;
alter table abroad_trend add constraint abroad_trend_geo_check check (geo in ('DE', 'US', 'PL'));
alter table scan_request drop constraint if exists scan_request_geo_check;
alter table scan_request add constraint scan_request_geo_check check (geo is null or geo in ('DE', 'US', 'PL'));
