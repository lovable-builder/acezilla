-- Coming from abroad: rising searches abroad are promoted into watched keywords (source 'rising'), and ones the AI
-- says are not a product are remembered (source 'skip') so they are not asked about again.
alter table keyword_twin drop constraint if exists keyword_twin_source_check;
alter table keyword_twin add constraint keyword_twin_source_check check (source in ('niche','ai','user','rising','skip'));
