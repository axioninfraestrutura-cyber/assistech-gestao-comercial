-- AssisPrint — Auditech: computadores sem agente (ex.: notebook pessoal de visitante) imprimindo pela fila do servidor.
-- Ligado, o vigia das cotas do servidor recusa na hora qualquer documento de computador que não esteja cadastrado no
-- AssisPrint (sem o agente instalado). As pessoas de "Nunca bloquear" continuam imprimindo.
alter table clientes add column if not exists cotas_desconhecidos boolean not null default false;
grant select (cotas_desconhecidos) on public.clientes to authenticated;
revoke insert (cotas_desconhecidos), update (cotas_desconhecidos) on public.clientes from authenticated;

-- histórico: recusa por computador desconhecido
alter table cota_eventos drop constraint if exists cota_eventos_limite_check;
alter table cota_eventos add constraint cota_eventos_limite_check check (limite in ('setor', 'computador', 'desconhecido'));

-- a Assistech (auditech.cotas) ou o gestor do cliente (portal.cotas) escolhem
create or replace function configurar_desconhecidos(c bigint, bloquear boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not ((eh_equipe() and pode('auditech.cotas')) or (c = meu_cliente() and pode('portal.cotas'))) then
    raise exception 'Sem permissão para mudar esta opção'; end if;
  update clientes set cotas_desconhecidos = coalesce(bloquear, false) where id = c;
end $$;
revoke execute on function configurar_desconhecidos(bigint, boolean) from public, anon;
grant execute on function configurar_desconhecidos(bigint, boolean) to authenticated;
