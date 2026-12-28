-- Coming from abroad also works for the German market: Germany's own series for a niche keyword is kept with geo DE.
alter table abroad_trend drop constraint if exists abroad_trend_geo_check;
alter table abroad_trend add constraint abroad_trend_geo_check check (geo in ('US', 'GB', 'PL', 'DE'));
