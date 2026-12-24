-- Keyword explorer: one row per keyword the owner checked. Demand (Google Trends Poland 5 years, autocomplete, YouTube) is
-- stored when checked; marketplace evidence comes from market_snapshot rows with the same keyword. Written by the server.
create table keyword_check (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace on delete cascade,
  keyword text not null check (char_length(keyword) between 2 and 80),
  demand jsonb not null default '{}',
  verdict jsonb,
  checked_at timestamptz not null default now(),
  unique (workspace_id, keyword)
);
create index keyword_check_ws on keyword_check (workspace_id, checked_at desc);
alter table public.keyword_check enable row level security;
create policy ws_member_read on public.keyword_check for select to authenticated using (private.is_member(workspace_id));
