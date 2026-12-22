-- Impressoras A3: contadores A3 (P&B e cor) separados e preços próprios por página A3.
-- As páginas A3 saem do total de P&B/cor (A4) e são cobradas pelo preço A3 (da impressora ou do contrato).
-- Sem preço A3 cadastrado, as páginas A3 continuam contando como páginas normais.
alter table equipamentos add column if not exists a3 boolean not null default false;          -- imprime A3
alter table equipamentos add column if not exists a3_auto boolean not null default false;     -- detectado pelo agente
alter table equipamentos add column if not exists contador_a3_pb bigint;
alter table equipamentos add column if not exists contador_a3_cor bigint;
alter table equipamentos add column if not exists valor_pagina_a3_pb numeric;
alter table equipamentos add column if not exists valor_pagina_a3_cor numeric;
alter table leituras add column if not exists a3_pb bigint;
alter table leituras add column if not exists a3_cor bigint;
alter table clientes add column if not exists valor_a3_pb numeric;
alter table clientes add column if not exists valor_a3_cor numeric;
grant select (valor_a3_pb, valor_a3_cor), insert (valor_a3_pb, valor_a3_cor), update (valor_a3_pb, valor_a3_cor) on clientes to authenticated;

drop function if exists public.consumo(bigint, timestamptz, timestamptz);
create function public.consumo(c bigint, de timestamptz, ate timestamptz)
returns table(equipamento_id bigint, total bigint, pb bigint, cor bigint, leitura_inicial timestamptz, leitura_final timestamptz, a3_pb bigint, a3_cor bigint)
language sql stable set search_path to 'public' as $$
  select e.id,
    greatest(coalesce(f.total, 0) - coalesce(i.total, 0), 0),
    greatest(coalesce(f.pb, 0) - coalesce(i.pb, 0), 0),
    greatest(coalesce(f.cor, 0) - coalesce(i.cor, 0), 0),
    i.lida_em, f.lida_em,
    case when f.a3_pb is not null and i.a3_pb is not null then greatest(f.a3_pb - i.a3_pb, 0) else 0 end,
    case when f.a3_cor is not null and i.a3_cor is not null then greatest(f.a3_cor - i.a3_cor, 0) else 0 end
  from public.equipamentos e
  left join lateral (
    select * from public.leituras l where l.equipamento_id = e.id and l.lida_em <= ate order by l.lida_em desc limit 1) f on true
  left join lateral (
    select * from (
      (select * from public.leituras l where l.equipamento_id = e.id and l.lida_em < de order by l.lida_em desc limit 1)
      union all
      (select * from public.leituras l where l.equipamento_id = e.id and l.lida_em >= de and l.lida_em <= ate order by l.lida_em limit 1)
    ) x order by x.lida_em limit 1) i on true
  where e.cliente_id = c;
$$;
revoke all on function public.consumo(bigint, timestamptz, timestamptz) from public, anon;
grant execute on function public.consumo(bigint, timestamptz, timestamptz) to authenticated, service_role;

drop function if exists public.consumo_detalhe(bigint, timestamptz, timestamptz);
create function public.consumo_detalhe(c bigint, de timestamptz, ate timestamptz)
returns table(equipamento_id bigint, ini_total bigint, ini_pb bigint, ini_cor bigint, fim_total bigint, fim_pb bigint, fim_cor bigint,
  leitura_inicial timestamptz, leitura_final timestamptz, ini_a3_pb bigint, ini_a3_cor bigint, fim_a3_pb bigint, fim_a3_cor bigint)
language sql stable set search_path to 'public' as $$
  select e.id, i.total, i.pb, i.cor, f.total, f.pb, f.cor, i.lida_em, f.lida_em, i.a3_pb, i.a3_cor, f.a3_pb, f.a3_cor
  from public.equipamentos e
  left join lateral (
    select * from public.leituras l where l.equipamento_id = e.id and l.lida_em <= ate order by l.lida_em desc limit 1) f on true
  left join lateral (
    select * from (
      (select * from public.leituras l where l.equipamento_id = e.id and l.lida_em < de order by l.lida_em desc limit 1)
      union all
      (select * from public.leituras l where l.equipamento_id = e.id and l.lida_em >= de and l.lida_em <= ate order by l.lida_em limit 1)
    ) x order by x.lida_em limit 1) i on true
  where e.cliente_id = c;
$$;
revoke all on function public.consumo_detalhe(bigint, timestamptz, timestamptz) from public, anon;
grant execute on function public.consumo_detalhe(bigint, timestamptz, timestamptz) to authenticated, service_role;

-- consumo mensal por impressora com as páginas A3
drop function if exists public.consumo_mensal_eq(bigint, integer);
create function public.consumo_mensal_eq(c bigint, meses integer default 12)
returns table(mes date, equipamento_id bigint, total bigint, pb bigint, cor bigint, a3_pb bigint, a3_cor bigint)
language sql stable set search_path to 'public' as $$
  select m::date, x.equipamento_id, x.total, x.pb, x.cor, x.a3_pb, x.a3_cor
  from generate_series(date_trunc('month', now()) - make_interval(months => greatest(meses, 1) - 1), date_trunc('month', now()), interval '1 month') m
  cross join lateral public.consumo(c, m, m + interval '1 month' - interval '1 second') x
  order by m, x.equipamento_id;
$$;
revoke all on function public.consumo_mensal_eq(bigint, integer) from public, anon;
grant execute on function public.consumo_mensal_eq(bigint, integer) to authenticated, service_role;
