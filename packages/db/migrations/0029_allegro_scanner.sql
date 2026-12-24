-- Allegro market scans: a companion browser extension reads public Allegro search results and posts them here.
create table scanner_token (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace on delete cascade,
  token_hash text not null unique,
  label text not null default 'Browser scanner',
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

create table scan_request (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace on delete cascade,
  category_id uuid references categories on delete set null,
  keyword text not null check (char_length(keyword) between 2 and 80),
  status text not null default 'pending' check (status in ('pending','claimed','done','failed')),
  error text,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  completed_at timestamptz
);

create table market_snapshot (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace on delete cascade,
  category_id uuid references categories on delete set null,
  keyword text not null,
  week date not null,
  scanned_at timestamptz not null default now(),
  offer_total integer,
  cards integer not null default 0,
  median_price numeric,
  sponsored_share numeric,
  offers jsonb not null default '[]'
);

alter table trend_signals drop constraint if exists trend_signals_source_check;
alter table trend_signals add constraint trend_signals_source_check
  check (source in ('google_keywords','google_trends','news_pl','allegro_market','meta_ad_library','tiktok_own_ads','wikipedia_views','youtube'));

do $$
declare t text;
begin
  foreach t in array array['scanner_token','scan_request','market_snapshot']
  loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;
-- Members can read requests and snapshots. Tokens are never readable from the browser; everything is written by the server.
create policy ws_member_read on scan_request for select to authenticated using (private.is_member(workspace_id));
create policy ws_member_read on market_snapshot for select to authenticated using (private.is_member(workspace_id));
grant select on scan_request, market_snapshot to authenticated;

create index on scan_request (workspace_id, status, created_at);
create index on market_snapshot (workspace_id, category_id, keyword, week);
