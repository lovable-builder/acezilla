-- Copy: one best seller's full listing, one competitor ad in detail and the page it sends people to, read by the Chrome
-- scanner (scan_request.marketplace 'listing', 'ad_detail', 'landing'); and the saved comparisons with the AI's suggestions.
-- Written by the server; workspace members can read them.
create table if not exists listing_read (
  workspace_id uuid not null references workspace on delete cascade,
  source text not null check (source in ('allegro', 'amazon', 'aliexpress', 'ceneo', 'meta_ad', 'tiktok_ad', 'bing_ad', 'landing')),
  external_id text not null,
  url text,
  data jsonb not null default '{}',
  read_at timestamptz not null default now(),
  primary key (workspace_id, source, external_id)
);
alter table listing_read enable row level security;
create policy ws_member_read on listing_read for select to authenticated using (private.is_member(workspace_id));

create table if not exists copy_brief (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace on delete cascade,
  kind text not null check (kind in ('listing', 'ad')),
  -- What was compared: theirs {source, external_id} and yours {channel, id}.
  subject jsonb not null,
  facts jsonb not null default '{}',
  ai jsonb,
  created_at timestamptz not null default now()
);
create index if not exists copy_brief_ws on copy_brief (workspace_id, kind, created_at desc);
alter table copy_brief enable row level security;
create policy ws_member_read on copy_brief for select to authenticated using (private.is_member(workspace_id));

-- The scanner's new jobs: a listing page, one ad's detail page and the page that ad links to. The address goes in search_term.
alter table scan_request drop constraint scan_request_marketplace_check;
alter table scan_request add constraint scan_request_marketplace_check check (marketplace in ('allegro','amazon','aliexpress','meta_ads','google_ads','google_search','tiktok','tiktok_ads','forums','ceneo','bing_ads','google_trends','listing','ad_detail','landing'));
