-- Preparation alerts: holiday + trend radar moments emailed ahead of time, per market workspace.
alter table workspace add column if not exists prep_alerts text not null default 'both'
  check (prep_alerts in ('both', 'weekly', 'off'));

create table if not exists public.prep_alert (
  workspace_id uuid not null references workspace on delete cascade,
  key text not null,
  kind text not null check (kind in ('digest', 'urgent', 'event')),
  sent_at timestamptz not null default now(),
  primary key (workspace_id, key)
);
alter table public.prep_alert enable row level security;
create policy ws_member_read on public.prep_alert for select to authenticated using (private.is_member(workspace_id));
