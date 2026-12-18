-- Relatórios: identificação do contrato e contadores inicial/final por impressora no período
alter table clientes add column if not exists contrato text;
comment on column clientes.contrato is 'Identificação do contrato que sai nos relatórios (ex.: CONTRATO ASSISTECH Nº 2017/07)';
grant select (contrato) on clientes to authenticated;

create or replace function public.consumo_detalhe(c bigint, de timestamptz, ate timestamptz)
returns table(equipamento_id bigint, ini_total bigint, ini_pb bigint, ini_cor bigint, fim_total bigint, fim_pb bigint, fim_cor bigint, leitura_inicial timestamptz, leitura_final timestamptz)
language sql stable set search_path to 'public'
as $$
  select e.id, i.total, i.pb, i.cor, f.total, f.pb, f.cor, i.lida_em, f.lida_em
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
grant execute on function public.consumo_detalhe(bigint, timestamptz, timestamptz) to authenticated;
