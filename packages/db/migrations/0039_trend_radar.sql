-- Trend radar: Google's rising searches per product category, swept daily, for terms nobody is watching yet.
-- radar_hit is one row per term, day, time window and category; radar_term is the rolled-up view with the AI's
-- product check, the 5-year shape and the alert level. Written by the server (cron), read by members.
create table radar_hit (
  workspace_id uuid not null references workspace on delete cascade,
  term text not null check (char_length(term) between 3 and 60),
  day date not null,
  time_window text not null check (time_window in ('today 1-m', 'today 3-m')),
  category_id int not null,
  growth int not null,
  breakout boolean not null default false,
  primary key (workspace_id, term, day, time_window, category_id)
);
create index radar_hit_day on radar_hit (workspace_id, day desc);

create table radar_term (
  workspace_id uuid not null references workspace on delete cascade,
  term text not null check (char_length(term) between 3 and 60),
  first_seen date not null,
  last_seen date not null,
  windows text[] not null default '{}',
  category_ids int[] not null default '{}',
  days_seen int not null default 1,
  best_growth int not null default 0,
  breakout boolean not null default false,
  classified boolean not null default false,
  product boolean,
  term_type text,
  product_category text,
  en text,
  fits boolean,
  shape jsonb,
  shape_at timestamptz,
  level text not null default 'quiet' check (level in ('breaking_out', 'spike', 'rising', 'seasonal', 'cooling', 'quiet')),
  rank int not null default 0,
  status text not null default 'new' check (status in ('new', 'watched', 'ignored')),
  alerted_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, term)
);
create index radar_term_rank on radar_term (workspace_id, rank desc);

alter table public.radar_hit enable row level security;
alter table public.radar_term enable row level security;
create policy ws_member_read on public.radar_hit for select to authenticated using (private.is_member(workspace_id));
create policy ws_member_read on public.radar_term for select to authenticated using (private.is_member(workspace_id));
