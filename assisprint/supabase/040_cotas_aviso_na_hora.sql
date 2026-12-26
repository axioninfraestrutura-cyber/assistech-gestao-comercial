-- AssisPrint 040: mudança de cota vale na hora no servidor de impressão (agente 1.19+)
-- Cada cliente tem um canal de avisos secreto (Supabase Realtime, broadcast). Quando a cota, os extras, as pessoas de
-- "Nunca bloquear", o setor de um computador ou a opção dos computadores sem agente mudam, o banco manda um aviso
-- "mudou" (sem dados) nesse canal. O vigia das cotas, que fica ouvindo, busca as regras novas pela função coleta
-- (com o token do agente) no mesmo segundo. A busca de 1 em 1 minuto continua como reserva.

alter table clientes add column if not exists canal_aviso text not null default replace(gen_random_uuid()::text, '-', '');
-- o nome do canal não aparece para o portal (só a função coleta o entrega ao agente)
revoke select (canal_aviso), insert (canal_aviso), update (canal_aviso) on public.clientes from authenticated, anon;

create or replace function avisar_cotas(c bigint) returns void
language plpgsql security definer set search_path = public as $$
declare k text;
begin
  select canal_aviso into k from clientes where id = c and cotas_ligadas = true;
  if k is null then return; end if;
  perform realtime.send('{}'::jsonb, 'mudou', 'ap-' || k, false);
exception when others then null;   -- o aviso nunca impede a gravação
end $$;
revoke execute on function avisar_cotas(bigint) from public, anon, authenticated;

create or replace function trg_avisar_cotas() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform avisar_cotas(coalesce(case when tg_op = 'DELETE' then old.cliente_id else new.cliente_id end, old.cliente_id));
  return null;
end $$;

create or replace function trg_avisar_cotas_cliente() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform avisar_cotas(new.id);
  return null;
end $$;

drop trigger if exists avisar_cotas on cotas_setor;
create trigger avisar_cotas after insert or update or delete on cotas_setor for each row execute function trg_avisar_cotas();
drop trigger if exists avisar_cotas on cotas_computador;
create trigger avisar_cotas after insert or update or delete on cotas_computador for each row execute function trg_avisar_cotas();
drop trigger if exists avisar_cotas on cotas_excecoes;
create trigger avisar_cotas after insert or update or delete on cotas_excecoes for each row execute function trg_avisar_cotas();
drop trigger if exists avisar_cotas on cotas_extras;
create trigger avisar_cotas after insert or update or delete on cotas_extras for each row execute function trg_avisar_cotas();
-- computador: só quando muda o setor, o nome ou ganha/perde o agente (a coleta atualiza outras colunas o tempo todo)
drop trigger if exists avisar_cotas on ativos;
create trigger avisar_cotas after update of setor, hostname, maquina_id on ativos for each row
  when (old.setor is distinct from new.setor or old.hostname is distinct from new.hostname or old.maquina_id is distinct from new.maquina_id)
  execute function trg_avisar_cotas();
drop trigger if exists avisar_cotas_novo on ativos;
create trigger avisar_cotas_novo after insert or delete on ativos for each row execute function trg_avisar_cotas();
drop trigger if exists avisar_cotas on clientes;
create trigger avisar_cotas after update of cotas_desconhecidos, dia_fechamento on clientes for each row
  when (old.cotas_desconhecidos is distinct from new.cotas_desconhecidos or old.dia_fechamento is distinct from new.dia_fechamento)
  execute function trg_avisar_cotas_cliente();
