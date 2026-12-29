-- Page cache: one counter per workspace (and '*' for data shared by all workspaces) that goes up whenever
-- the data behind the cached pages changes. The app keeps each page's data until its counter moves,
-- so a tab opens from memory and still shows new data the moment it is saved.
create table if not exists data_version (
  scope text primary key,
  v bigint not null default 1,
  at timestamptz not null default now()
);
alter table data_version enable row level security;
-- No policies: only the service role reads or writes it.

create or replace function bump_data_version() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_argv[0] = 'global' then
    insert into data_version(scope) values ('*')
      on conflict (scope) do update set v = data_version.v + 1, at = now();
  else
    insert into data_version(scope)
      select distinct workspace_id::text from changed where workspace_id is not null
      on conflict (scope) do update set v = data_version.v + 1, at = now();
  end if;
  return null;
end $$;
revoke all on function bump_data_version() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['market_snapshot', 'trend_scores', 'categories', 'order'] loop
    execute format('drop trigger if exists dv_ins on %I', t);
    execute format('drop trigger if exists dv_upd on %I', t);
    execute format('drop trigger if exists dv_del on %I', t);
    execute format('create trigger dv_ins after insert on %I referencing new table as changed for each statement execute function bump_data_version()', t);
    execute format('create trigger dv_upd after update on %I referencing new table as changed for each statement execute function bump_data_version()', t);
    execute format('create trigger dv_del after delete on %I referencing old table as changed for each statement execute function bump_data_version()', t);
  end loop;
end $$;

drop trigger if exists dv_all on market_chart;
create trigger dv_all after insert or update or delete on market_chart
  for each statement execute function bump_data_version('global');
