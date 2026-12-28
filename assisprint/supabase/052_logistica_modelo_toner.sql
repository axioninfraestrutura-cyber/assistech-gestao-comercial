-- AssisPrint 052: modelo do toner nos pedidos da Logística
-- logistica_toners_estoque(): toners com quantidade no estoque (código, marca, modelo, cor, quantidade e as impressoras
--   em que servem), para a Logística escolher, mesmo sem a permissão de ver a tela de Estoque.
-- logistica_toner_modelo(): (quem monta rotas ou altera chamados) troca o modelo do toner de uma cor num pedido aberto. Só aceita um toner que tem no estoque.

create or replace function logistica_toners_estoque() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'codigo', i.codigo, 'marca', i.marca, 'modelo', i.modelo, 'cor', i.cor,
      'quantidade', i.quantidade, 'compat', (select coalesce(jsonb_agg(c.modelo_impressora order by c.id), '[]'::jsonb) from estoque_compat c where c.item_id = i.id))
    order by i.marca, i.modelo), '[]'::jsonb)
  from estoque_itens i
  where i.tipo = 'Toner' and i.quantidade > 0
    and (eh_admin() or pode('logistica.ver') or pode('logistica.rotas') or pode('toner.ver') or pode('chamados.editar') or pode('estoque.ver') or pode('estoque.editar')) $$;

create or replace function logistica_toner_modelo(p_chamado bigint, p_cor text, p_item bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ch chamados; it estoque_itens; novo text;
begin
  if not (eh_admin() or pode('logistica.rotas') or pode('chamados.editar')) then raise exception 'Sem permissão para alterar o modelo do toner.'; end if;
  select * into ch from chamados where id = p_chamado for update;
  if ch.id is null or ch.tipo <> 'Toner' then raise exception 'Pedido de toner não encontrado.'; end if;
  if ch.status = 'Concluído' then raise exception 'Este pedido já foi concluído.'; end if;
  if p_cor not in ('preto', 'ciano', 'magenta', 'amarelo') or coalesce((ch.toner ->> p_cor)::int, 0) <= 0 then
    raise exception 'Este pedido não tem toner dessa cor.'; end if;
  select * into it from estoque_itens where id = p_item and tipo = 'Toner' and quantidade > 0;
  if it.id is null then raise exception 'Esse toner não tem no estoque.'; end if;
  if it.cor not in (p_cor, 'nao_aplica') then raise exception 'Esse toner é de outra cor.'; end if;
  novo := left(coalesce(nullif(trim(it.codigo), ''), it.modelo), 40);
  update chamados set toner = coalesce(toner, '{}'::jsonb)
      || jsonb_build_object('modelos', coalesce(toner -> 'modelos', '{}'::jsonb) || jsonb_build_object(p_cor, novo))
    where id = p_chamado;
  return (select toner from chamados where id = p_chamado);
end $$;

revoke all on function logistica_toners_estoque() from public, anon;
revoke all on function logistica_toner_modelo(bigint, text, bigint) from public, anon;
grant execute on function logistica_toners_estoque() to authenticated;
grant execute on function logistica_toner_modelo(bigint, text, bigint) to authenticated;
