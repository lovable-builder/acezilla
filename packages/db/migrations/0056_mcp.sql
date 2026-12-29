-- acezilla MCP (Claude, Claude Code): personal keys and OAuth sign-in. Only hashes of keys, tokens and codes are stored.
create table if not exists mcp_token (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null default 'Personal key',
  kind text not null check (kind in ('key', 'oauth')),
  client_id text,
  token_hash text not null unique,
  refresh_hash text unique,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
create index if not exists mcp_token_user on mcp_token (user_id);

create table if not exists mcp_client (
  client_id text primary key,
  name text not null,
  redirect_uris text[] not null,
  created_at timestamptz not null default now()
);

create table if not exists mcp_code (
  code_hash text primary key,
  client_id text not null references mcp_client(client_id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  redirect_uri text not null,
  challenge text not null,
  expires_at timestamptz not null,
  used_at timestamptz
);

-- Every tool call, for the record (what Claude read or started, and when).
create table if not exists mcp_call (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  tool text not null,
  args jsonb,
  ok boolean not null,
  at timestamptz not null default now()
);
create index if not exists mcp_call_at on mcp_call (at);

alter table mcp_token enable row level security;
alter table mcp_client enable row level security;
alter table mcp_code enable row level security;
alter table mcp_call enable row level security;

-- Column list for the MCP describe_data tool (service role only).
create or replace function public.mcp_columns() returns table(table_name text, column_name text)
language sql stable security definer set search_path = public as $$
  select c.table_name::text, c.column_name::text from information_schema.columns c where c.table_schema = 'public' order by c.table_name, c.ordinal_position;
$$;
revoke all on function public.mcp_columns() from public, anon, authenticated;
grant execute on function public.mcp_columns() to service_role;
