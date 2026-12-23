-- AssisPrint — Auditech: cópia dos documentos impressos, guardada SÓ no servidor de impressão do cliente.
-- Nada do conteúdo sobe para o AssisPrint: aqui fica só a configuração (ligada, dias, usuário do Windows que pode abrir)
-- e o resumo que o agente informa (quantos arquivos, espaço, última cópia, erro).
alter table clientes add column if not exists copias_ligadas boolean not null default false;
alter table clientes add column if not exists copias_dias integer not null default 15 check (copias_dias between 1 and 90);
alter table clientes add column if not exists copias_usuario text;   -- usuário do Windows (gestor) que pode abrir a pasta no servidor
-- a tabela clientes tem permissão por coluna: o portal lê, mas só configurar_copias() muda
grant select (copias_ligadas, copias_dias, copias_usuario) on public.clientes to authenticated;
revoke insert (copias_ligadas, copias_dias, copias_usuario), update (copias_ligadas, copias_dias, copias_usuario) on public.clientes from authenticated;

-- resumo da pasta de cópias em cada servidor (o agente informa a cada 15 minutos)
alter table ativos add column if not exists copias_info jsonb;

-- ligar/desligar: equipe com auditech.cotas. Dias e usuário do Windows: equipe (auditech.cotas) ou gestor do cliente (portal.cotas).
create or replace function configurar_copias(c bigint, ligar boolean default null, dias integer default null, usuario text default null)
returns void language plpgsql security definer set search_path = public as $$
declare equipe boolean := eh_equipe() and pode('auditech.cotas');
        gestor boolean := not eh_equipe() and meu_cliente() = c and pode('portal.cotas');
begin
  if not (equipe or gestor) then raise exception 'Sem permissão para configurar as cópias'; end if;
  if ligar is not null and not equipe then raise exception 'Só a Assistech liga ou desliga as cópias'; end if;
  if usuario is not null and usuario !~ '^[A-Za-z0-9._\\ -]{0,80}$' then raise exception 'Usuário do Windows inválido'; end if;
  update clientes set copias_ligadas = coalesce(ligar, copias_ligadas), copias_dias = coalesce(dias, copias_dias),
    copias_usuario = case when usuario is null then copias_usuario else nullif(trim(usuario), '') end
  where id = c;
end $$;
revoke execute on function configurar_copias(bigint, boolean, integer, text) from public, anon;
grant execute on function configurar_copias(bigint, boolean, integer, text) to authenticated;
