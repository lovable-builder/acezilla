-- Best sellers → Everything: Amazon.pl joins (search sorted by best sellers, with Amazon's "bought in the past month").
alter table market_chart drop constraint if exists market_chart_source_check;
alter table market_chart add constraint market_chart_source_check check (source in ('amazon_us_best','amazon_us_new','amazon_de','amazon_pl','aliexpress_pl','aliexpress_de'));
