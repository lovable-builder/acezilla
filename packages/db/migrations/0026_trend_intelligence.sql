-- Trend Intelligence (docs/TREND_INTELLIGENCE.md): the six tables of the loop
-- signals -> radar -> decisions -> sales -> accuracy, plus a product-to-category map.
-- Written by the server (admin client); workspace members can read.
-- Weeks are stored as the Monday (date) of that week.

create table categories (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace on delete cascade,
  slug text not null,
  name text not null,
  keywords text[] not null default '{}',          -- search terms for the demand signal
  competitor_pages text[] not null default '{}',  -- Meta pages to watch in the Ad Library
  launch_date date,
  created_at timestamptz not null default now(),
  unique (workspace_id, slug)
);

create table product_category (
  workspace_id uuid not null references workspace on delete cascade,
  source text not null check (source in ('woocommerce','allegro')),
  external_id text not null,
  category_id uuid not null references categories on delete cascade,
  primary key (workspace_id, source, external_id)
);

create table trend_signals (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace on delete cascade,
  category_id uuid not null references categories on delete cascade,
  week date not null,
  source text not null check (source in ('google_keywords','meta_ad_library','tiktok_own_ads','wikipedia_views','youtube')),
  raw_value numeric,
  normalized_score numeric check (normalized_score between 0 and 100),
  detail jsonb not null default '{}',
  fetched_at timestamptz not null default now(),
  unique (category_id, week, source)
);

create table trend_scores (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace on delete cascade,
  category_id uuid not null references categories on delete cascade,
  week date not null,
  composite_score numeric not null check (composite_score between 0 and 100),
  direction text not null check (direction in ('rising','flat','falling')),
  confidence text not null check (confidence in ('low','medium','high')),
  sources_used int not null default 0,
  rationale jsonb not null default '{}',
  created_at timestamptz not null default now(),
  unique (category_id, week)
);

create table budget_recommendations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace on delete cascade,
  category_id uuid not null references categories on delete cascade,
  week date not null,
  platform text not null check (platform in ('meta','google','tiktok')),
  suggested_shift_pct numeric not null,           -- negative = move budget away, positive = towards
  rationale text not null,
  status text not null default 'draft' check (status in ('draft','approved','applied','rejected')),
  suggestion_id uuid references suggestion on delete set null,  -- the approval/audit_log trail lives on the suggestion
  decided_by uuid references auth.users on delete set null,
  decided_at timestamptz,
  applied_at timestamptz,
  reject_reason text,
  created_at timestamptz not null default now(),
  unique (category_id, week, platform)
);

create table sales_actuals (
  workspace_id uuid not null references workspace on delete cascade,
  category_id uuid not null references categories on delete cascade,
  week date not null,
  channel text not null check (channel in ('woocommerce','allegro')),
  revenue numeric not null default 0,             -- net of VAT, workspace currency
  units int not null default 0,
  updated_at timestamptz not null default now(),
  primary key (category_id, week, channel)
);

create table prediction_accuracy (
  workspace_id uuid not null references workspace on delete cascade,
  category_id uuid not null references categories on delete cascade,
  week date not null,                             -- the week the call was about
  predicted_direction text not null,
  actual_direction text not null,
  hit boolean not null,
  computed_at timestamptz not null default now(),
  primary key (category_id, week)
);

alter table suggestion drop constraint if exists suggestion_source_check;
alter table suggestion add constraint suggestion_source_check check (source in ('rule','copilot','anomaly','builder','trend'));

do $$ declare t text; begin
  foreach t in array array['categories','product_category','trend_signals','trend_scores','budget_recommendations','sales_actuals','prediction_accuracy']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy ws_member_read on public.%I for select to authenticated using (private.is_member(workspace_id))', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

create index on trend_scores (workspace_id, week);
create index on budget_recommendations (workspace_id, status, week);
create index on sales_actuals (workspace_id, week);
