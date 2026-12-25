-- Trend radar AI: one analysis per find (selling and content advice) and market summaries over the whole radar.
alter table radar_term add column analysis jsonb, add column analysis_at timestamptz;
create table radar_brief (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace on delete cascade,
  brief jsonb not null,
  created_at timestamptz not null default now()
);
create index radar_brief_ws on radar_brief (workspace_id, created_at desc);
alter table public.radar_brief enable row level security;
create policy ws_member_read on public.radar_brief for select to authenticated using (private.is_member(workspace_id));
