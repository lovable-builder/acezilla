-- Coming from abroad watches the US and the UK. Germany is a full market of its own (Trend radar, the DE workspace),
-- so its abroad phrases and reads are removed. Old Germany scan jobs stay as history.
delete from keyword_twin where geo = 'DE';
delete from abroad_trend where geo = 'DE';
alter table keyword_twin drop constraint if exists keyword_twin_geo_check;
alter table keyword_twin add constraint keyword_twin_geo_check check (geo in ('US', 'GB'));
alter table abroad_trend drop constraint if exists abroad_trend_geo_check;
alter table abroad_trend add constraint abroad_trend_geo_check check (geo in ('US', 'GB', 'PL'));
alter table scan_request drop constraint if exists scan_request_geo_check;
alter table scan_request add constraint scan_request_geo_check check (geo is null or geo in ('US', 'GB', 'PL', 'DE'));
