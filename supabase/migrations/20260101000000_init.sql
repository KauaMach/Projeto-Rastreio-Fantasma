-- Fantasmão GPS: esquema do banco (Supabase / Postgres).
-- Aplicar com `supabase db push` ou colando este arquivo no SQL Editor do painel.

-- ---------------------------------------------------------------- tabelas
-- Rota (trajeto, paradas, tempos). Uma linha só (id = 1). Editada pela Edge Function save-route.
create table if not exists public.route (
  id          int primary key default 1 check (id = 1),
  data        jsonb not null,
  updated_at  timestamptz not null default now()
);

-- Último estado de cada veículo. Os apps assinam esta tabela (Realtime).
-- ts / rx são epoch em segundos (mesma convenção do servidor FastAPI).
create table if not exists public.vehicle_state (
  id              text primary key,
  lat             double precision,
  lon             double precision,
  speed_kmh       double precision,
  speed_ema_kmh   double precision not null default 0,
  course          double precision,
  sats            int,
  hdop            double precision,
  ts              double precision not null default 0,   -- hora do último ponto BOM
  rx              double precision not null default 0,   -- hora do último lote recebido (bom ou ruim)
  s               double precision,                      -- distância percorrida na volta (m)
  offroute_m      double precision,
  jumps           int not null default 0,
  updated_at      timestamptz not null default now()
);

-- Histórico de todos os pontos (inclusive descartados, com `flag`): usado na calibração.
create table if not exists public.fixes (
  id          bigint generated always as identity primary key,
  ts          double precision not null,
  vehicle     text not null,
  lat         double precision not null,
  lon         double precision not null,
  speed_kmh   double precision,
  course      double precision,
  sats        int,
  hdop        double precision,
  s_m         double precision,
  offroute_m  double precision,
  gps_ts      bigint,
  flag        text not null default ''
);
create index if not exists fixes_ts_idx on public.fixes (ts);

-- Alertas de chegada pedidos pelo app (um disparo por alerta).
create table if not exists public.alerts (
  id          uuid primary key default gen_random_uuid(),
  push_token  text not null,
  stop_id     text not null,
  minutes     int  not null check (minutes between 1 and 15),
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '2 hours',
  fired_at    timestamptz
);
create index if not exists alerts_pending_idx on public.alerts (expires_at) where fired_at is null;
create index if not exists alerts_token_idx on public.alerts (push_token);

-- Quem pode editar a rota (e-mails de usuários do Supabase Auth).
create table if not exists public.admins (
  email text primary key
);

-- ---------------------------------------------------------------- segurança (RLS)
alter table public.route         enable row level security;
alter table public.vehicle_state enable row level security;
alter table public.fixes         enable row level security;
alter table public.alerts        enable row level security;
alter table public.admins        enable row level security;

-- Leitura pública SÓ de route e vehicle_state (o app web e o app Android usam a chave anon).
drop policy if exists "route: leitura publica" on public.route;
create policy "route: leitura publica" on public.route
  for select to anon, authenticated using (true);

drop policy if exists "vehicle_state: leitura publica" on public.vehicle_state;
create policy "vehicle_state: leitura publica" on public.vehicle_state
  for select to anon, authenticated using (true);

-- fixes, alerts e admins: nenhuma policy = ninguém lê/escreve pela chave anon.
-- Só as Edge Functions (service_role, que ignora RLS) acessam. Reforço explícito:
revoke all on public.fixes, public.alerts, public.admins from anon, authenticated;
-- route e vehicle_state: anon só pode ler (as escritas vão pela Edge Function).
revoke insert, update, delete, truncate on public.route, public.vehicle_state from anon, authenticated;
-- Grants explícitos: funcionam mesmo com "Grant API access to new tables" desmarcado
-- no painel (a leitura continua limitada pelas policies de RLS acima).
grant usage on schema public to anon, authenticated, service_role;
grant select on public.route, public.vehicle_state to anon, authenticated;
grant all on public.route, public.vehicle_state, public.fixes, public.alerts, public.admins to service_role;
grant usage, select on all sequences in schema public to service_role;

-- ---------------------------------------------------------------- tempo real
do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'vehicle_state') then
    alter publication supabase_realtime add table public.vehicle_state;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'route') then
    alter publication supabase_realtime add table public.route;
  end if;
end $$;

-- ---------------------------------------------------------------- limpeza (OPCIONAL)
-- O plano grátis tem 500 MB. Com 1 ponto a cada 5 s o histórico ocupa ~3 MB por dia de uso.
-- Para apagar pontos com mais de 30 dias todo dia às 03:00 (horário de Brasília):
--   1) Painel > Database > Extensions > ative "pg_cron"
--   2) rode:
--
--   select cron.schedule('fantasmao-limpeza', '0 6 * * *', $job$
--     delete from public.fixes  where ts < extract(epoch from now() - interval '30 days');
--     delete from public.alerts where expires_at < now() - interval '1 day';
--   $job$);
