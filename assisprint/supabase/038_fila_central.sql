-- AssisPrint — Auditech: fila central (servidor de impressão) configurada pelo próprio agente.
-- Ligada para a empresa, o agente do servidor (opção Auditech) compartilha as impressoras de rede e informa as filas;
-- o agente de cada computador (sem Auditech) liga na fila do servidor para todos os usuários, tira a impressora direta
-- (mesmo IP, guardando como era para poder devolver) e passa a impressora padrão para a fila do servidor.
alter table clientes add column if not exists fila_central boolean not null default false;
alter table clientes add column if not exists fila_servidor text;              -- nome do computador servidor (ex.: SRV-01)
alter table clientes add column if not exists fila_todos boolean not null default false;   -- false: só os computadores da lista
alter table clientes add column if not exists fila_computadores text[] not null default '{}';
alter table clientes add column if not exists fila_aviso boolean not null default true;    -- liberar a mensagem de cota na tela
grant select (fila_central, fila_servidor, fila_todos, fila_computadores, fila_aviso) on public.clientes to authenticated;
revoke insert (fila_central, fila_servidor, fila_todos, fila_computadores, fila_aviso),
  update (fila_central, fila_servidor, fila_todos, fila_computadores, fila_aviso) on public.clientes from authenticated;

alter table ativos add column if not exists filas jsonb;        -- servidor: impressoras de rede e como estão compartilhadas
alter table ativos add column if not exists fila_estado jsonb;  -- computador: ligado na fila central, impressoras tiradas, erro

-- só a Assistech liga e escolhe onde vale (muda a impressão de todos os computadores da empresa)
create or replace function configurar_fila(c bigint, ligar boolean, servidor text, todos boolean, computadores text[], aviso boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (eh_equipe() and pode('auditech.cotas')) then raise exception 'Sem permissão para configurar a fila central'; end if;
  if ligar and coalesce(trim(servidor), '') = '' then raise exception 'Escolha o servidor de impressão'; end if;
  if servidor is not null and servidor !~ '^[[:alnum:]._-]{1,63}$' then raise exception 'Nome do servidor inválido'; end if;
  update clientes set fila_central = ligar, fila_servidor = nullif(upper(trim(servidor)), ''), fila_todos = coalesce(todos, false),
    fila_computadores = coalesce((select array_agg(distinct upper(trim(x))) from unnest(computadores) x where trim(x) ~ '^[[:alnum:]._-]{1,63}$'), '{}'),
    fila_aviso = coalesce(aviso, true)
  where id = c;
end $$;
revoke execute on function configurar_fila(bigint, boolean, text, boolean, text[], boolean) from public, anon;
grant execute on function configurar_fila(bigint, boolean, text, boolean, text[], boolean) to authenticated;
