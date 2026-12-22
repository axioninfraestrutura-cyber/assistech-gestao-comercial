-- AssisPrint 027 — agente coletor no portal do cliente
-- Permissão "portal.agente": o gestor do cliente vê os computadores com o agente, as instalações,
-- a chave de instalação da própria empresa e baixa o instalador. Gerar nova chave, faixas de IP e
-- bloqueio de computadores continuam só com a Assistech (agente.gerenciar).

-- Gestor do cliente já vem com a permissão
update perfis set permissoes = permissoes || '{"portal.agente": true}'::jsonb where chave = 'cliente_admin';

-- Chave de instalação: Assistech, ou o cliente da própria empresa com a permissão
create or replace function chave_agente(c bigint) returns text language plpgsql security definer set search_path = public as $$
declare k text;
begin
  if not (pode('agente.gerenciar') or (c = meu_cliente() and pode('portal.agente'))) then
    raise exception 'Seu acesso não mostra a chave de instalação.';
  end if;
  select chave into k from agente_chaves where cliente_id = c;
  if k is null then
    insert into agente_chaves (cliente_id, chave, criada_por) values (c, gerar_chave_agente(), auth.uid()) returning chave into k;
  end if;
  return k;
end $$;

-- Computadores da empresa (situação do agente) e registro de instalações
drop policy if exists at_cliente on ativos;
create policy at_cliente on ativos for select to authenticated
  using (cliente_id = meu_cliente() and (pode('portal.parque') or pode('portal.chamados_abrir') or pode('portal.agente')));
drop policy if exists ae_cliente on agente_eventos;
create policy ae_cliente on agente_eventos for select to authenticated
  using (cliente_id = meu_cliente() and pode('portal.agente'));
