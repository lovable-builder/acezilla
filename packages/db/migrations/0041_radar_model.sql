-- Trend radar forecaster: the workspace's running track record (how far earlier forecasts missed, per horizon), used to
-- correct the bias and the band width of new forecasts.
create table radar_model (
  workspace_id uuid primary key references workspace on delete cascade,
  stats jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.radar_model enable row level security;
create policy ws_member_read on public.radar_model for select to authenticated using (private.is_member(workspace_id));
