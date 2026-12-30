-- Opportunities: one ranked list from every signal (abroad, radar, market research, best sellers, Everything, ads).

-- The same product under different names and languages ("wentylator sufitowy z lampą", "ceiling fan with light",
-- "Deckenventilator LED"): each phrase points to one product key, set by the AI once and cached here.
create table if not exists product_key (
  workspace_id uuid not null references workspace on delete cascade,
  phrase text not null,
  key text not null,
  name text not null,
  created_at timestamptz not null default now(),
  primary key (workspace_id, phrase)
);
create index if not exists product_key_key on product_key (workspace_id, key);

-- What you did with a suggestion: tried it, it sold well, it did not sell, or skip. Signals = which sources backed it then,
-- so the ranking learns which sources lead to sales for you.
create table if not exists opportunity_feedback (
  workspace_id uuid not null references workspace on delete cascade,
  key text not null,
  name text not null,
  status text not null check (status in ('tried', 'sold', 'flop', 'skip')),
  signals text[] not null default '{}',
  score int,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (workspace_id, key)
);

-- The weekly AI brief ("your 5 best moves this week"), one per workspace and week.
create table if not exists opportunity_brief (
  workspace_id uuid not null references workspace on delete cascade,
  week date not null,
  brief jsonb not null,
  created_at timestamptz not null default now(),
  primary key (workspace_id, week)
);

alter table product_key enable row level security;
alter table opportunity_feedback enable row level security;
alter table opportunity_brief enable row level security;
drop policy if exists ws_member_read on product_key;
drop policy if exists ws_member_read on opportunity_feedback;
drop policy if exists ws_member_read on opportunity_brief;
create policy ws_member_read on product_key for select to authenticated using (private.is_member(workspace_id));
create policy ws_member_read on opportunity_feedback for select to authenticated using (private.is_member(workspace_id));
create policy ws_member_read on opportunity_brief for select to authenticated using (private.is_member(workspace_id));

-- The Opportunities page is cached until one of its sources changes (see 0057).
do $$
declare t text;
begin
  foreach t in array array['product_key', 'opportunity_feedback', 'opportunity_brief', 'radar_term', 'abroad_trend', 'keyword_check', 'keyword_twin'] loop
    execute format('drop trigger if exists dv_ins on %I', t);
    execute format('drop trigger if exists dv_upd on %I', t);
    execute format('drop trigger if exists dv_del on %I', t);
    execute format('create trigger dv_ins after insert on %I referencing new table as changed for each statement execute function bump_data_version()', t);
    execute format('create trigger dv_upd after update on %I referencing new table as changed for each statement execute function bump_data_version()', t);
    execute format('create trigger dv_del after delete on %I referencing old table as changed for each statement execute function bump_data_version()', t);
  end loop;
end $$;
