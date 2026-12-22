-- Garantia de 30 dias do chamado finalizado: o cliente (ou a equipe) reabre o chamado informando o motivo.
-- O chamado volta como "Aguardando" para o mesmo técnico/terceirizado que atendeu (que toca em
-- "Começar atendimento" de novo) e os administradores recebem aviso.

alter table chamados add column if not exists garantia_vezes int not null default 0;
alter table chamados add column if not exists garantia_em timestamptz;

alter table chamado_eventos drop constraint if exists chamado_eventos_tipo_check;
alter table chamado_eventos add constraint chamado_eventos_tipo_check check (tipo = any (array['abertura', 'nota', 'status', 'atendente', 'garantia']));

create or replace function public.reabrir_garantia(p_chamado bigint, p_motivo text)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare ch chamados; motivo text := trim(coalesce(p_motivo, ''));
begin
  select * into ch from chamados where id = p_chamado for update;
  if not found then raise exception 'Chamado não encontrado.'; end if;
  if not (eh_equipe() or ch.cliente_id = meu_cliente()) then raise exception 'Sem permissão para reabrir este chamado.'; end if;
  if ch.status <> 'Concluído' then raise exception 'Só chamados finalizados podem ser reabertos pela garantia.'; end if;
  if not eh_admin() and (ch.concluido_em is null or ch.concluido_em < now() - interval '30 days') then
    raise exception 'A garantia deste chamado terminou em %.', to_char(coalesce(ch.concluido_em, now()) + interval '30 days', 'DD/MM/YYYY');
  end if;
  if length(motivo) < 5 then raise exception 'Conte o que voltou a acontecer (pelo menos algumas palavras).'; end if;
  perform set_config('ap.garantia', '1', true);
  update chamados set status = 'Aberto', concluido_em = null, concluido_por = null, atendimento_em = null, resposta = null,
    garantia_vezes = garantia_vezes + 1, garantia_em = now()
  where id = ch.id;
  insert into chamado_eventos (chamado_id, tipo, texto) values (ch.id, 'garantia', 'Reaberto pela garantia: ' || motivo);
  perform set_config('ap.garantia', '', true);
end $function$;
revoke all on function public.reabrir_garantia(bigint, text) from public, anon;
grant execute on function public.reabrir_garantia(bigint, text) to authenticated;

-- histórico: na reabertura pela garantia o evento é o da garantia (sem "Chamado reaberto" repetido)
create or replace function public.chamado_registrar()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if tg_op = 'INSERT' then
    insert into chamado_eventos (chamado_id, tipo, texto, fotos) values (new.id, 'abertura', new.descricao, new.fotos);
  else
    if new.atendente_id is distinct from old.atendente_id and new.atendente_nome is not null then
      insert into chamado_eventos (chamado_id, tipo, texto) values (new.id, 'atendente',
        case when new.status = 'Aberto' then
               case when old.atendente_nome is null then 'Direcionado para ' || new.atendente_nome
                    else 'Direcionado de ' || old.atendente_nome || ' para ' || new.atendente_nome end
             when old.atendente_nome is null then new.atendente_nome || ' assumiu o atendimento'
             else 'Transferido de ' || old.atendente_nome || ' para ' || new.atendente_nome end);
    end if;
    if new.status is distinct from old.status
       and coalesce(current_setting('ap.garantia', true), '') <> '1'
       and not (new.status = 'Aberto' and new.atendente_id is not null and new.atendente_id is distinct from old.atendente_id) then
      insert into chamado_eventos (chamado_id, tipo, texto) values (new.id, 'status',
        case new.status when 'Concluído' then 'Chamado finalizado' || coalesce(': ' || new.resposta, '')
                        when 'Em atendimento' then coalesce(new.atendente_nome || ' começou o atendimento', 'Chamado em atendimento')
                        else case when new.atendente_nome is not null then 'Voltou para aguardando ' || new.atendente_nome else 'Chamado reaberto' end end);
    end if;
  end if;
  return new;
end $function$;

-- avisos da equipe: garantia vai para quem atendeu e para os administradores
create or replace function public.chamado_notificar()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare
  ch chamados; num text; emp text; resumo text;
begin
  select * into ch from chamados where id = new.chamado_id;
  if not found then return new; end if;
  num := 'Nº ' || lpad(ch.id::text, 4, '0');
  select nome into emp from clientes where id = ch.cliente_id;
  resumo := left(coalesce(new.texto, case when cardinality(new.fotos) > 0 then 'Nova foto' else '' end), 140);
  if new.tipo = 'abertura' then
    insert into notificacoes (user_id, chamado_id, tipo, titulo, texto)
    select u.user_id, ch.id, 'novo', 'Novo chamado ' || num, coalesce(emp, '') || ' · ' || ch.tipo || coalesce(' · ' || nullif(resumo, ''), '')
    from usuarios u where u.ativo and u.papel = 'admin' and u.user_id is distinct from new.autor_id;
  elsif new.tipo = 'garantia' then
    insert into notificacoes (user_id, chamado_id, tipo, titulo, texto)
    select x.uid, ch.id, 'garantia', 'Chamado ' || num || ' reaberto pela garantia',
           coalesce(emp, '') || coalesce(' · volta para ' || ch.atendente_nome, '') || ' · ' || replace(coalesce(resumo, ''), 'Reaberto pela garantia: ', '')
    from (select ch.atendente_id as uid union select u.user_id from usuarios u where u.ativo and u.papel = 'admin') x
    where x.uid is not null and x.uid is distinct from new.autor_id;
  elsif new.tipo = 'atendente' then
    if ch.atendente_id is not null and ch.atendente_id is distinct from new.autor_id then
      insert into notificacoes (user_id, chamado_id, tipo, titulo, texto)
      values (ch.atendente_id, ch.id, 'transferido', 'Chamado ' || num || ' direcionado para você',
              coalesce(emp, '') || coalesce(' · ' || ch.servico_desc, '') || coalesce(' · por ' || new.autor_nome, ''));
    end if;
  elsif ch.atendente_id is not null then
    if ch.atendente_id is distinct from new.autor_id then
      insert into notificacoes (user_id, chamado_id, tipo, titulo, texto)
      values (ch.atendente_id, ch.id, 'atualizado', 'Chamado ' || num || ' atualizado',
              coalesce(new.autor_nome || ': ', '') || coalesce(nullif(resumo, ''), coalesce(emp, '')));
    end if;
  elsif new.autor_papel = 'cliente' then
    insert into notificacoes (user_id, chamado_id, tipo, titulo, texto)
    select u.user_id, ch.id, 'atualizado', 'Chamado ' || num || ' atualizado pelo cliente', coalesce(emp, '') || coalesce(': ' || nullif(resumo, ''), '')
    from usuarios u where u.ativo and u.papel = 'admin';
  end if;
  return new;
end $function$;

-- avisos do cliente: textos da garantia e do direcionamento (aguardando)
create or replace function public.chamado_notificar_cliente()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare ch chamados; num text; titulo text; resumo text;
begin
  if new.tipo = 'abertura' or coalesce(new.autor_papel, '') = 'cliente' then return new; end if;
  select * into ch from chamados where id = new.chamado_id;
  if not found then return new; end if;
  num := 'Nº ' || lpad(ch.id::text, 4, '0');
  resumo := left(coalesce(nullif(new.texto, ''), case when cardinality(new.fotos) > 0 then 'A Assistech adicionou uma foto' else '' end), 160);
  titulo := case
    when new.tipo = 'garantia' then 'Chamado ' || num || ' reaberto pela garantia'
    when new.tipo = 'status' and ch.status = 'Concluído' then 'Chamado ' || num || ' finalizado'
    when new.tipo = 'status' then 'Chamado ' || num || ': ' || lower(ch.status)
    when new.tipo = 'atendente' and ch.status = 'Aberto' then 'Chamado ' || num || ' direcionado a um técnico'
    when new.tipo = 'atendente' then 'Chamado ' || num || ' em atendimento'
    else 'Nova resposta no chamado ' || num end;
  insert into notificacoes (user_id, chamado_id, tipo, titulo, texto, link)
  select u, ch.id, 'chamado', titulo, nullif(resumo, ''), '#/chamado?id=' || ch.id
  from usuarios_do_cliente(ch.cliente_id, 'av_chamados') u where u is distinct from new.autor_id;
  return new;
end $function$;
