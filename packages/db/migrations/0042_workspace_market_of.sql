-- A market workspace (e.g. "RIMFYA" researching Germany) points at the shop workspace it belongs to. The flag switcher moves
-- between a workspace and its market workspaces; the Chrome scanner serves the whole family with one token.
alter table workspace add column if not exists market_of uuid references workspace(id) on delete cascade;
create index if not exists workspace_market_of_idx on workspace (market_of);
create unique index if not exists workspace_market_country_uq on workspace (market_of, country) where market_of is not null;
