-- Your own sourcing per opportunity product (typed in by hand, e.g. from 1688 and your forwarder's invoice). The margin on
-- Opportunities uses the landed cost from this; AliExpress retail prices are no longer used as a buying price.
create table if not exists product_sourcing (
  workspace_id uuid not null references workspace on delete cascade,
  key text not null,
  name text not null,
  url text,
  price numeric not null check (price > 0),          -- supplier price per piece, in `currency`
  currency text not null default 'CNY' check (currency in ('CNY', 'USD', 'EUR', 'PLN')),
  qty int not null default 100 check (qty > 0),       -- pieces in one order
  agent_pct numeric not null default 0,               -- buying agent fee, % of goods
  shipping numeric not null default 0,                -- freight China -> you for the whole order, in the workspace currency
  duty_pct numeric not null default 0,                -- customs duty, % of goods + freight
  other numeric not null default 0,                   -- other costs for the whole order (clearance, certificates, ...), workspace currency
  delivery numeric not null default 0,                -- packing + delivery to the customer, per piece, workspace currency
  sell numeric,                                       -- your planned selling price (gross); empty = the market price
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (workspace_id, key)
);

alter table product_sourcing enable row level security;
drop policy if exists ws_member_read on product_sourcing;
create policy ws_member_read on product_sourcing for select to authenticated using (private.is_member(workspace_id));

drop trigger if exists dv_ins on product_sourcing;
drop trigger if exists dv_upd on product_sourcing;
drop trigger if exists dv_del on product_sourcing;
create trigger dv_ins after insert on product_sourcing referencing new table as changed for each statement execute function bump_data_version();
create trigger dv_upd after update on product_sourcing referencing new table as changed for each statement execute function bump_data_version();
create trigger dv_del after delete on product_sourcing referencing old table as changed for each statement execute function bump_data_version();
