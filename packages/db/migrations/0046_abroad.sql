-- Coming from abroad: what is rising in Germany and the US while Poland is still quiet.
-- keyword_twin: how a shopper in DE / US searches for the same product as a Polish keyword (niche list, AI, or the user's edit).
-- abroad_trend: 5 years of weekly Google Trends interest for that twin phrase in DE / US, read by the Chrome scanner.
-- Written by the server; workspace members can read them.
create table if not exists keyword_twin (
  workspace_id uuid not null references workspace on delete cascade,
  keyword text not null check (char_length(keyword) between 2 and 80),
  geo text not null check (geo in ('DE', 'US')),
  phrase text not null check (char_length(phrase) between 2 and 80),
  source text not null check (source in ('niche', 'ai', 'user')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, keyword, geo)
);
alter table keyword_twin enable row level security;
create policy ws_member_read on keyword_twin for select to authenticated using (private.is_member(workspace_id));

create table if not exists abroad_trend (
  workspace_id uuid not null references workspace on delete cascade,
  keyword text not null,
  geo text not null check (geo in ('DE', 'US')),
  -- The phrase the series was read for (the twin, or a shorter one when Google had too few searches).
  phrase text not null,
  trend jsonb not null default '[]',
  -- Google's "rising" related searches in that country: new product ideas (query, value, breakout).
  rising jsonb not null default '[]',
  read_at timestamptz not null default now(),
  primary key (workspace_id, keyword, geo)
);
alter table abroad_trend enable row level security;
create policy ws_member_read on abroad_trend for select to authenticated using (private.is_member(workspace_id));

-- A Google Trends job may ask another country than the workspace's own (the lead markets).
alter table scan_request add column if not exists geo text;
alter table scan_request drop constraint if exists scan_request_geo_check;
alter table scan_request add constraint scan_request_geo_check check (geo is null or geo in ('DE', 'US'));
