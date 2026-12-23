-- AssisPrint — cota por computador: a cota do setor dividida entre as máquinas (ex.: PC 1 = 200, PC 2 = 300, setor = 500).
-- O vigia recusa o documento quando passa da cota do computador OU da cota do setor (a que acabar primeiro).
-- computador = nome do Windows em maiúsculas, sem domínio (ex.: DESKTOP-UFV5K4U), como o servidor de impressão vê.

create table if not exists cotas_computador (
  id bigint generated always as identity primary key,
  cliente_id bigint not null references clientes(id) on delete cascade,
  computador text not null check (computador = upper(computador) and computador <> ''),
  limite_pb integer check (limite_pb >= 0),
  limite_cor integer check (limite_cor >= 0),
  atualizado_em timestamptz not null default now(),
  atualizado_por text,
  unique (cliente_id, computador)
);
alter table cotas_computador enable row level security;
create policy cc_ver on cotas_computador for select to authenticated using ((eh_equipe() and pode('auditech.ver')) or (cliente_id = meu_cliente() and pode('portal.auditech')));
create policy cc_editar on cotas_computador for all to authenticated
  using ((eh_equipe() and pode('auditech.cotas')) or (cliente_id = meu_cliente() and pode('portal.cotas')))
  with check ((eh_equipe() and pode('auditech.cotas')) or (cliente_id = meu_cliente() and pode('portal.cotas')));
grant select, insert, update, delete on cotas_computador to authenticated;

-- páginas extras podem ser só para um computador (também somam no setor dele)
alter table cotas_extras add column if not exists computador text;
-- qual cota recusou o documento: 'setor' ou 'computador'
alter table cota_eventos add column if not exists limite text check (limite in ('setor', 'computador'));

create or replace function cotas_saldo_computador(c bigint)
returns table (computador text, limite_pb integer, limite_cor integer, extra_pb integer, extra_cor integer, usado_pb integer, usado_cor integer)
language sql stable security invoker set search_path = public as $$
  with p as (select cota_inicio_periodo(dia_fechamento) de from clientes where id = c),
  usos as (
    select upper(split_part(ltrim(i.computador, '\'), '.', 1)) pc,
      sum(case when coalesce(i.cor, false) then 0 else i.folhas end)::int pb, sum(case when coalesce(i.cor, false) then i.folhas else 0 end)::int cor
    from impressoes i, p where i.cliente_id = c and coalesce(i.computador, '') <> '' and i.impresso_em >= (p.de::timestamp at time zone 'America/Manaus') group by 1),
  ext as (select e.computador pc, sum(e.pb)::int pb, sum(e.cor)::int cor from cotas_extras e, p where e.cliente_id = c and e.computador is not null and e.periodo_de = p.de group by 1),
  pcs as (select k.computador pc from cotas_computador k where k.cliente_id = c union select usos.pc from usos union select ext.pc from ext)
  select x.pc, k.limite_pb, k.limite_cor, coalesce(ext.pb, 0), coalesce(ext.cor, 0), coalesce(usos.pb, 0), coalesce(usos.cor, 0)
  from pcs x
  left join cotas_computador k on k.cliente_id = c and k.computador = x.pc
  left join usos on usos.pc = x.pc
  left join ext on ext.pc = x.pc
  order by 1;
$$;
grant execute on function cotas_saldo_computador(bigint) to authenticated;
