-- What your own buyers say: WooCommerce product reviews (pushed by the plugin), Allegro seller ratings and Allegro return
-- reasons (read by the Allegro sync). Only the product, the rating and the text are kept: never the buyer's name or email.
-- Written by the server; read by the AI market analysis.
create table customer_voice (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace on delete cascade,
  platform text not null check (platform in ('woocommerce', 'allegro')),
  kind text not null check (kind in ('review', 'rating', 'return')),
  external_id text not null check (char_length(external_id) between 1 and 120),
  product text check (char_length(product) <= 200),
  rating smallint check (rating between 1 and 5),
  positive boolean,
  body text not null default '' check (char_length(body) <= 1000),
  at timestamptz not null,
  unique (workspace_id, platform, external_id)
);
create index customer_voice_ws on customer_voice (workspace_id, at desc);
alter table public.customer_voice enable row level security;
create policy ws_member_read on public.customer_voice for select to authenticated using (private.is_member(workspace_id));
