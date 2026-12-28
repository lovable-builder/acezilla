-- Copy: the AI's analysis of their product page on its own (before any comparison with yours).
alter table copy_brief drop constraint if exists copy_brief_kind_check;
alter table copy_brief add constraint copy_brief_kind_check check (kind in ('listing', 'ad', 'listing_read'));
