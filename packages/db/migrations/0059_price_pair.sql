-- Opportunities margin: like-for-like prices. A keyword search on AliExpress and on Allegro/Amazon returns mixed products
-- (an "ambilight tv" search on AliExpress returns plain LED strips; "wentylator sufitowy" on Allegro mixes 50 zł bathroom
-- fans with 490 zł ceiling fans), so the medians of the two lists compare different things. The AI picks, per keyword, the
-- offers on both sides that are the same product a shopper searching it wants; buy and sell come only from those.
-- Cached per keyword and redone when either list is read again (snap = both reading times).
create table if not exists price_pair (
  workspace_id uuid not null references workspace on delete cascade,
  keyword text not null,
  snap text not null,
  product text,
  buy numeric,
  sell numeric,
  buy_n int not null default 0,
  sell_n int not null default 0,
  examples jsonb not null default '{}',
  created_at timestamptz not null default now(),
  primary key (workspace_id, keyword)
);

alter table price_pair enable row level security;
drop policy if exists ws_member_read on price_pair;
create policy ws_member_read on price_pair for select to authenticated using (private.is_member(workspace_id));

drop trigger if exists dv_ins on price_pair;
drop trigger if exists dv_upd on price_pair;
drop trigger if exists dv_del on price_pair;
create trigger dv_ins after insert on price_pair referencing new table as changed for each statement execute function bump_data_version();
create trigger dv_upd after update on price_pair referencing new table as changed for each statement execute function bump_data_version();
create trigger dv_del after delete on price_pair referencing old table as changed for each statement execute function bump_data_version();
