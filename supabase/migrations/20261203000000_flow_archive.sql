-- Daily flow archive for future backtests. Written only by the server (service role).
create table if not exists public.idx_daily_flow (
  symbol        text    not null check (symbol ~ '^[A-Z0-9]{2,8}$'),
  trade_date    date    not null,
  close         numeric,
  previous      numeric,
  high          numeric,
  low           numeric,
  volume        numeric,
  value         numeric,
  frequency     numeric,
  foreign_buy   numeric,
  foreign_sell  numeric,
  net_foreign   numeric,
  source        text    not null,
  rounded       boolean not null default false,
  recorded_at   timestamptz not null default now(),
  primary key (symbol, trade_date)
);
create index if not exists idx_daily_flow_date on public.idx_daily_flow (trade_date);

create table if not exists public.idx_broker_summary (
  symbol        text    not null check (symbol ~ '^[A-Z0-9]{2,8}$'),
  trade_date    date    not null,
  side          text    not null check (side in ('buy','sell')),
  rank          smallint not null check (rank > 0),
  broker        text    not null,
  lots          numeric,
  value         numeric,
  avg_price     numeric,
  source        text    not null default 'ipot',
  rounded       boolean not null default false,
  recorded_at   timestamptz not null default now(),
  primary key (symbol, trade_date, side, rank)
);
create index if not exists idx_broker_summary_date on public.idx_broker_summary (trade_date);

-- No policies: anon/authenticated roles get nothing; the service role bypasses RLS.
alter table public.idx_daily_flow enable row level security;
alter table public.idx_broker_summary enable row level security;
