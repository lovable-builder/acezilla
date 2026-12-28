-- Extra addresses that also get the preparation emails (up to 5 per workspace).
alter table workspace add column if not exists prep_emails text[] not null default '{}'
  check (cardinality(prep_emails) <= 5);
