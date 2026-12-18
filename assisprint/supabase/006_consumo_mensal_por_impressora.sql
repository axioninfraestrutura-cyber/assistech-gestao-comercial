-- AssisPrint 006: páginas por mês separadas por impressora (gráfico com filtro de impressoras)
-- Mesma regra do consumo(): roda com as permissões de quem chama, então o cliente só vê as impressoras dele.
create or replace function public.consumo_mensal_eq(c bigint, meses integer default 12)
returns table(mes date, equipamento_id bigint, total bigint, pb bigint, cor bigint)
language sql stable set search_path to 'public'
as $$
  select m::date, x.equipamento_id, x.total, x.pb, x.cor
  from generate_series(date_trunc('month', now()) - make_interval(months => greatest(meses, 1) - 1), date_trunc('month', now()), interval '1 month') m
  cross join lateral public.consumo(c, m, m + interval '1 month' - interval '1 second') x
  order by m, x.equipamento_id;
$$;
revoke all on function public.consumo_mensal_eq(bigint, integer) from public, anon;
grant execute on function public.consumo_mensal_eq(bigint, integer) to authenticated;
