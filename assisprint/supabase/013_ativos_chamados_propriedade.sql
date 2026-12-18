-- AssisPrint 013: nº do ativo nos equipamentos de TI, chamado de manutenção para computador/notebook/monitor
-- e propriedade do equipamento (Assistech em locação, próprio do cliente ou ainda a confirmar)

-- 1) Propriedade: o que o agente encontra chega "a confirmar" (vinculo nulo) até a equipe dizer de quem é
alter table ativos alter column vinculo drop not null;
alter table ativos alter column vinculo set default null;
comment on column ativos.vinculo is 'locacao = da Assistech (locação); cliente = próprio do cliente (sem locação); nulo = a confirmar';

-- 2) Nº do ativo (etiqueta de patrimônio): único entre os equipamentos de TI e também entre as impressoras
comment on column ativos.patrimonio is 'Número do ativo (etiqueta de patrimônio)';
create unique index if not exists ativos_patrimonio_uk on ativos (upper(trim(patrimonio))) where patrimonio is not null and trim(patrimonio) <> '';

create or replace function ativo_numero_livre() returns trigger language plpgsql security definer set search_path = public as $$
declare num text; outro text;
begin
  if tg_table_name = 'ativos' then num := new.patrimonio; else num := new.numero_ativo; end if;
  num := nullif(upper(trim(num)), '');
  if num is null then return new; end if;
  if tg_table_name = 'ativos' then
    select coalesce(nullif(apelido, ''), modelo, 'impressora') into outro from equipamentos where upper(trim(numero_ativo)) = num limit 1;
    if found then raise exception 'O ativo % já está na impressora %.', num, outro using errcode = '23505'; end if;
  else
    select concat_ws(' ', marca, modelo) into outro from ativos where upper(trim(patrimonio)) = num limit 1;
    if found then raise exception 'O ativo % já está no equipamento %.', num, outro using errcode = '23505'; end if;
  end if;
  return new;
end $$;
drop trigger if exists ativo_numero_livre on ativos;
create trigger ativo_numero_livre before insert or update of patrimonio on ativos for each row execute function ativo_numero_livre();
drop trigger if exists equip_numero_livre on equipamentos;
create trigger equip_numero_livre before insert or update of numero_ativo on equipamentos for each row execute function ativo_numero_livre();

-- 3) Chamado ligado a um equipamento de TI
alter table chamados add column if not exists ativo_id bigint references ativos(id) on delete set null;
create index if not exists chamados_ativo_idx on chamados (ativo_id) where ativo_id is not null;
comment on column chamados.ativo_id is 'Computador, notebook, monitor etc. do chamado (manutenção)';

-- o equipamento tem de ser do mesmo cliente do chamado
create or replace function chamado_ativo_ok() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.ativo_id is not null and not exists (select 1 from ativos where id = new.ativo_id and cliente_id = new.cliente_id) then
    raise exception 'Este equipamento não é desta empresa.';
  end if;
  return new;
end $$;
drop trigger if exists chamado_ativo_ok on chamados;
create trigger chamado_ativo_ok before insert or update of ativo_id, cliente_id on chamados for each row execute function chamado_ativo_ok();

-- o cliente só abre chamado para os próprios equipamentos
drop policy if exists ch_cliente_abrir on chamados;
create policy ch_cliente_abrir on chamados for insert to authenticated with check (
  cliente_id = meu_cliente() and status = 'Aberto' and aberto_por = auth.uid() and resposta is null
  and atendente_id is null and atendente_nome is null and concluido_por is null
  and (equipamento_id is null or ver_equip(equipamento_id))
  and (ativo_id is null or exists (select 1 from ativos a where a.id = ativo_id and a.cliente_id = meu_cliente())));

revoke execute on function ativo_numero_livre() from public, anon, authenticated;
revoke execute on function chamado_ativo_ok() from public, anon, authenticated;

-- 4) Histórico da edição em palavras ("de quem é: Assistech (locação)", "nº do ativo: 000123")
create or replace function ativo_editado() returns trigger language plpgsql security definer set search_path = public as $$
declare mud text[] := '{}';
begin
  new.updated_at := now();
  if auth.uid() is null then return new; end if;   -- mudanças do agente são registradas pela função
  if new.setor is distinct from old.setor then mud := mud || ('setor: ' || coalesce(old.setor, '—') || ' → ' || coalesce(new.setor, '—')); end if;
  if new.responsavel is distinct from old.responsavel then mud := mud || ('responsável: ' || coalesce(new.responsavel, '—')); end if;
  if new.situacao is distinct from old.situacao then mud := mud || ('situação: ' || replace(new.situacao, '_', ' ')); end if;
  if new.patrimonio is distinct from old.patrimonio then mud := mud || ('nº do ativo: ' || coalesce(new.patrimonio, '—')); end if;
  if new.vinculo is distinct from old.vinculo then
    mud := mud || ('de quem é: ' || case new.vinculo when 'locacao' then 'Assistech (locação)' when 'cliente' then 'próprio do cliente' else 'a confirmar' end);
  end if;
  if cardinality(mud) > 0 then
    insert into ativo_historico (ativo_id, tipo, texto) values (new.id, 'edicao', 'Editado por ' || coalesce((select nome from usuarios where user_id = auth.uid()), 'equipe') || ': ' || array_to_string(mud, '; '));
  end if;
  return new;
end $$;
