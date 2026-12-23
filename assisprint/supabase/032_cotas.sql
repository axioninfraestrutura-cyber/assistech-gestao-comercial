-- AssisPrint — Auditech: cotas de impressão por setor (bloqueio no servidor de impressão)
-- Cada setor recebe uma cota de páginas P&B e outra de páginas coloridas por mês de faturamento
-- (do dia de fechamento do contrato até o dia anterior no mês seguinte). Estourou: o servidor recusa o trabalho inteiro.
-- O setor vem do computador que imprimiu (cadastro do computador no AssisPrint).
-- Sem internet o servidor libera a impressão e registra no histórico ("offline").

alter table clientes add column if not exists cotas_ligadas boolean not null default false;
-- cor do trabalho (registro 805 do Windows: Color 2 = colorido); null = não informado (conta como P&B)
alter table impressoes add column if not exists cor boolean;

create table if not exists cotas_setor (
  id bigint generated always as identity primary key,
  cliente_id bigint not null references clientes(id) on delete cascade,
  setor text not null,
  limite_pb integer check (limite_pb >= 0),        -- null = sem limite
  limite_cor integer check (limite_cor >= 0),
  atualizado_em timestamptz not null default now(),
  atualizado_por text,
  unique (cliente_id, setor)
);

-- páginas extras liberadas para o mês atual (suporte da Assistech ou gestor do cliente)
create table if not exists cotas_extras (
  id bigint generated always as identity primary key,
  cliente_id bigint not null references clientes(id) on delete cascade,
  setor text not null,
  pb integer not null default 0 check (pb >= 0),
  cor integer not null default 0 check (cor >= 0),
  motivo text,
  periodo_de date not null,                        -- mês de faturamento em que vale
  criado_em timestamptz not null default now(),
  criado_por uuid default auth.uid(),
  criado_por_nome text
);
create index if not exists cotas_extras_cli on cotas_extras (cliente_id, periodo_de);

-- pessoas que nunca são bloqueadas (ex.: diretoria). usuario = nome do usuário do Windows, sem o domínio
create table if not exists cotas_excecoes (
  id bigint generated always as identity primary key,
  cliente_id bigint not null references clientes(id) on delete cascade,
  usuario text not null,
  motivo text,
  criado_em timestamptz not null default now(),
  criado_por_nome text,
  unique (cliente_id, usuario)
);

-- histórico: trabalhos recusados por cota e trabalhos liberados sem internet
create table if not exists cota_eventos (
  id bigint generated always as identity primary key,
  cliente_id bigint not null references clientes(id) on delete cascade,
  tipo text not null check (tipo in ('bloqueio', 'offline', 'sem_paginas')),
  em timestamptz not null,
  servidor text,
  usuario text,
  computador text,
  setor text,
  impressora text,
  documento text,
  paginas integer,
  copias integer,
  cor boolean,
  saldo integer,                                   -- páginas que restavam no setor quando o trabalho chegou
  aviso_entregue boolean,                          -- a mensagem apareceu no computador de quem imprimiu
  recebido_em timestamptz not null default now(),
  unique (cliente_id, servidor, em, documento, usuario)
);
create index if not exists cota_eventos_cli on cota_eventos (cliente_id, em desc);

alter table cotas_setor enable row level security;
alter table cotas_extras enable row level security;
alter table cotas_excecoes enable row level security;
alter table cota_eventos enable row level security;

-- equipe: ver com auditech.ver; configurar cotas com auditech.cotas; liberar extra com auditech.liberar
-- cliente: ver com portal.auditech; dividir cotas, liberar extra e exceções com portal.cotas
create policy cs_ver on cotas_setor for select to authenticated using ((eh_equipe() and pode('auditech.ver')) or (cliente_id = meu_cliente() and pode('portal.auditech')));
create policy cs_editar on cotas_setor for all to authenticated
  using ((eh_equipe() and pode('auditech.cotas')) or (cliente_id = meu_cliente() and pode('portal.cotas')))
  with check ((eh_equipe() and pode('auditech.cotas')) or (cliente_id = meu_cliente() and pode('portal.cotas')));
create policy ce_ver on cotas_extras for select to authenticated using ((eh_equipe() and pode('auditech.ver')) or (cliente_id = meu_cliente() and pode('portal.auditech')));
create policy ce_criar on cotas_extras for insert to authenticated
  with check ((eh_equipe() and (pode('auditech.liberar') or pode('auditech.cotas'))) or (cliente_id = meu_cliente() and pode('portal.cotas')));
create policy ce_apagar on cotas_extras for delete to authenticated
  using ((eh_equipe() and pode('auditech.cotas')) or (cliente_id = meu_cliente() and pode('portal.cotas')));
create policy cx_ver on cotas_excecoes for select to authenticated using ((eh_equipe() and pode('auditech.ver')) or (cliente_id = meu_cliente() and pode('portal.auditech')));
create policy cx_editar on cotas_excecoes for all to authenticated
  using ((eh_equipe() and pode('auditech.cotas')) or (cliente_id = meu_cliente() and pode('portal.cotas')))
  with check ((eh_equipe() and pode('auditech.cotas')) or (cliente_id = meu_cliente() and pode('portal.cotas')));
create policy cv_ver on cota_eventos for select to authenticated using ((eh_equipe() and pode('auditech.ver')) or (cliente_id = meu_cliente() and pode('portal.auditech')));

grant select, insert, update, delete on cotas_setor, cotas_extras, cotas_excecoes to authenticated;
grant select on cota_eventos to authenticated;
revoke insert, update, delete on cota_eventos from anon, authenticated;

-- ligar/desligar as cotas de um cliente: só a equipe com auditech.cotas (o cliente não altera a tabela clientes)
create or replace function ligar_cotas(c bigint, ligar boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (eh_equipe() and pode('auditech.cotas')) then raise exception 'Sem permissão para ligar as cotas'; end if;
  update clientes set cotas_ligadas = ligar where id = c;
end $$;
revoke all on function ligar_cotas(bigint, boolean) from public, anon;
grant execute on function ligar_cotas(bigint, boolean) to authenticated;

-- início do mês de faturamento que contém o momento "em" (dia de fechamento do contrato; 1 se não houver)
create or replace function cota_inicio_periodo(dia integer, em timestamptz default now()) returns date
language sql immutable set search_path = public, pg_temp as $$
  select case when extract(day from (em at time zone 'America/Manaus'))::int >= least(greatest(coalesce(dia, 1), 1), 28)
    then make_date(extract(year from (em at time zone 'America/Manaus'))::int, extract(month from (em at time zone 'America/Manaus'))::int, least(greatest(coalesce(dia, 1), 1), 28))
    else (make_date(extract(year from (em at time zone 'America/Manaus'))::int, extract(month from (em at time zone 'America/Manaus'))::int, least(greatest(coalesce(dia, 1), 1), 28)) - interval '1 month')::date end;
$$;

-- saldo de cada setor no mês de faturamento atual (security invoker: cada um só vê o que a RLS deixa)
create or replace function cotas_saldo(c bigint)
returns table (setor text, limite_pb integer, limite_cor integer, extra_pb integer, extra_cor integer, usado_pb integer, usado_cor integer, periodo_de date, periodo_ate date)
language sql stable security invoker set search_path = public as $$
  with p as (select cota_inicio_periodo(dia_fechamento) de from clientes where id = c),
  usos as (
    select i.setor, sum(case when coalesce(i.cor, false) then 0 else i.folhas end)::int pb, sum(case when coalesce(i.cor, false) then i.folhas else 0 end)::int cor
    from impressoes i, p where i.cliente_id = c and i.setor is not null and i.impresso_em >= (p.de::timestamp at time zone 'America/Manaus') group by i.setor),
  ext as (select e.setor, sum(e.pb)::int pb, sum(e.cor)::int cor from cotas_extras e, p where e.cliente_id = c and e.periodo_de = p.de group by e.setor),
  setores as (select s.setor from cotas_setor s where s.cliente_id = c union select usos.setor from usos union select ext.setor from ext)
  select s.setor, cs.limite_pb, cs.limite_cor, coalesce(ext.pb, 0), coalesce(ext.cor, 0), coalesce(usos.pb, 0), coalesce(usos.cor, 0), p.de, (p.de + interval '1 month' - interval '1 day')::date
  from setores s cross join p
  left join cotas_setor cs on cs.cliente_id = c and cs.setor = s.setor
  left join usos on usos.setor = s.setor
  left join ext on ext.setor = s.setor
  order by s.setor;
$$;
grant execute on function cotas_saldo(bigint) to authenticated;

-- permissões novas: o gestor do cliente divide as cotas
update perfis set permissoes = permissoes || '{"portal.cotas": true}'::jsonb where chave = 'cliente_admin';

-- a tabela clientes tem permissão por coluna: o portal lê cotas_ligadas, mas só ligar_cotas() muda o valor
grant select (cotas_ligadas) on public.clientes to authenticated;
revoke insert (cotas_ligadas), update (cotas_ligadas) on public.clientes from authenticated;
