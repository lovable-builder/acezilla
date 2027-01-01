-- 1688 suppliers per Opportunities product: the Chinese search the AI wrote, and the 1688 offers it judged to be the same
-- product (read by the owner's Chrome scanner). Suggest-only: nothing is bought or written anywhere.
create table if not exists supplier_match (
  workspace_id uuid not null references workspace(id) on delete cascade,
  key text not null,
  name text not null,
  query text not null,
  en text,
  examples jsonb,
  status text not null default 'searching' check (status in ('searching', 'matched', 'failed')),
  error text,
  snap text,
  offers jsonb,
  requested_at timestamptz not null default now(),
  matched_at timestamptz,
  primary key (workspace_id, key)
);

alter table supplier_match enable row level security;
drop policy if exists ws_member_read on supplier_match;
create policy ws_member_read on supplier_match for select to authenticated using (private.is_member(workspace_id));

drop trigger if exists dv_ins on supplier_match;
drop trigger if exists dv_upd on supplier_match;
drop trigger if exists dv_del on supplier_match;
create trigger dv_ins after insert on supplier_match referencing new table as changed for each statement execute function bump_data_version();
create trigger dv_upd after update on supplier_match referencing new table as changed for each statement execute function bump_data_version();
create trigger dv_del after delete on supplier_match referencing old table as changed for each statement execute function bump_data_version();
