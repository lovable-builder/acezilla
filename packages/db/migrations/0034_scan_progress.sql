-- When the browser scanner actually opened the page, so the app can show "scanning now" instead of just "taken".
alter table scan_request add column if not exists started_at timestamptz;
