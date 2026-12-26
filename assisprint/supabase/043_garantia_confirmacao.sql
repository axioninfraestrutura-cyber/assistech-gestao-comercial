-- AssisPrint 043: chamado reaberto pela garantia só é finalizado pelo técnico depois de duas confirmações:
--   1) o cliente confirma que o problema foi resolvido (portal);
--   2) o administrador (ou quem tem a permissão "chamados.liberar") libera o técnico para finalizar.
-- As duas ficam guardadas no chamado e no histórico, e voltam a zero se o chamado for reaberto de novo.

alter table chamados add column if not exists cliente_ok_em timestamptz;
alter table chamados add column if not exists cliente_ok_por text;
alter table chamados add column if not exists liberado_em timestamptz;
alter table chamados add column if not exists liberado_por text;

alter table chamado_eventos drop constraint if exists chamado_eventos_tipo_check;
alter table chamado_eventos add constraint chamado_eventos_tipo_check check (tipo = any (array['abertura', 'nota', 'status', 'atendente', 'garantia', 'confirmacao']));

-- as confirmações só mudam pelas funções abaixo; o técnico não finaliza o reaberto sem as duas
create or replace function public.chamado_guarda_garantia() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
begin
  if coalesce(current_setting('ap.entrega', true), '') = '1' then return new; end if;   -- entrega de toner finalizada pelo motorista (046)
  if old.status = 'Concluído' and new.status <> 'Concluído' then
    new.cliente_ok_em := null; new.cliente_ok_por := null; new.liberado_em := null; new.liberado_por := null;
  elsif (new.cliente_ok_em, new.cliente_ok_por, new.liberado_em, new.liberado_por) is distinct from (old.cliente_ok_em, old.cliente_ok_por, old.liberado_em, old.liberado_por)
     and coalesce(current_setting('ap.confirmacao', true), '') <> '1' and auth.uid() is not null then
    raise exception 'As confirmações do chamado reaberto só mudam pelos botões de confirmar e liberar.';
  end if;
  if new.status = 'Concluído' and old.status <> 'Concluído' and new.garantia_vezes > 0 and auth.uid() is not null and not eh_admin()
     and (new.cliente_ok_em is null or new.liberado_em is null) then
    raise exception 'Chamado reaberto pela garantia: só pode ser finalizado depois que o cliente confirmar que foi resolvido e o responsável liberar.';
  end if;
  return new;
end $function$;
drop trigger if exists chamado_guarda_garantia on chamados;
create trigger chamado_guarda_garantia before update on chamados for each row execute function chamado_guarda_garantia();

-- 1) cliente confirma que foi resolvido
create or replace function public.confirmar_resolvido(p_chamado bigint)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare ch chamados; quem text; num text;
begin
  select * into ch from chamados where id = p_chamado for update;
  if not found then raise exception 'Chamado não encontrado.'; end if;
  if ch.cliente_id is distinct from meu_cliente() and not eh_admin() then raise exception 'Só o cliente confirma que o problema foi resolvido.'; end if;
  if ch.status = 'Concluído' or ch.garantia_vezes = 0 then raise exception 'Este chamado não está reaberto pela garantia.'; end if;
  if ch.cliente_ok_em is not null then return; end if;
  select nome into quem from usuarios where user_id = auth.uid();
  num := 'Nº ' || lpad(ch.id::text, 4, '0');
  perform set_config('ap.confirmacao', '1', true);
  update chamados set cliente_ok_em = now(), cliente_ok_por = coalesce(quem, 'Cliente') where id = ch.id;
  perform set_config('ap.confirmacao', '', true);
  insert into chamado_eventos (chamado_id, tipo, texto) values (ch.id, 'confirmacao', 'Cliente confirmou que o problema foi resolvido');
  -- quem libera o técnico fica sabendo (o técnico recebe pelo aviso do histórico)
  insert into notificacoes (user_id, chamado_id, tipo, titulo, texto, link)
  select u, ch.id, 'garantia', 'Chamado ' || num || ': cliente confirmou a solução',
         'Libere ' || coalesce(ch.atendente_nome, 'o técnico') || ' para finalizar o chamado reaberto.', '#/chamado?id=' || ch.id
  from usuarios_com_perm('chamados.liberar') u where u is distinct from auth.uid() and u is distinct from ch.atendente_id;
end $function$;

-- 2) responsável libera o técnico para finalizar
create or replace function public.liberar_finalizacao(p_chamado bigint)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare ch chamados; quem text;
begin
  if not (eh_admin() or pode('chamados.liberar')) then raise exception 'Sem permissão para liberar a finalização.'; end if;
  select * into ch from chamados where id = p_chamado for update;
  if not found then raise exception 'Chamado não encontrado.'; end if;
  if ch.status = 'Concluído' or ch.garantia_vezes = 0 then raise exception 'Este chamado não está reaberto pela garantia.'; end if;
  if ch.liberado_em is not null then return; end if;
  select nome into quem from usuarios where user_id = auth.uid();
  perform set_config('ap.confirmacao', '1', true);
  update chamados set liberado_em = now(), liberado_por = coalesce(quem, 'Administrador') where id = ch.id;
  perform set_config('ap.confirmacao', '', true);
  insert into chamado_eventos (chamado_id, tipo, texto) values (ch.id, 'confirmacao',
    coalesce(quem, 'O responsável') || ' liberou o técnico para finalizar' || case when ch.cliente_ok_em is null then ' (falta o cliente confirmar)' else '' end);
end $function$;

revoke all on function public.confirmar_resolvido(bigint) from public, anon;
revoke all on function public.liberar_finalizacao(bigint) from public, anon;
grant execute on function public.confirmar_resolvido(bigint) to authenticated;
grant execute on function public.liberar_finalizacao(bigint) to authenticated;
