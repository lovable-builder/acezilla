-- Firecrawl credits spent, one row per paid run (Best sellers → Everything, Coming from abroad), so runs stay inside the monthly budget.
create table if not exists firecrawl_usage (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  kind text not null,
  credits integer not null check (credits >= 0)
);
create index if not exists firecrawl_usage_at on firecrawl_usage (at);
alter table firecrawl_usage enable row level security;
