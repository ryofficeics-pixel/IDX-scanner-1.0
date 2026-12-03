-- Cursor for the slow daily backfill done by /api/flow-record (walks backwards one date at a time).
create table if not exists public.flow_backfill_state (
  id          text primary key,
  cursor_date date not null,
  updated_at  timestamptz not null default now()
);
alter table public.flow_backfill_state enable row level security;
