-- Notificações dos técnicos (sino do app e barra de notificação do Android) e transferência de técnico.

-- 1) Histórico: diferencia "assumiu" de "transferido"
create or replace function chamado_registrar() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into chamado_eventos (chamado_id, tipo, texto, fotos) values (new.id, 'abertura', new.descricao, new.fotos);
  else
    if new.atendente_id is distinct from old.atendente_id and new.atendente_nome is not null then
      insert into chamado_eventos (chamado_id, tipo, texto) values (new.id, 'atendente',
        case when old.atendente_nome is null then new.atendente_nome || ' assumiu o atendimento'
             else 'Transferido de ' || old.atendente_nome || ' para ' || new.atendente_nome end);
    end if;
    if new.status is distinct from old.status then
      insert into chamado_eventos (chamado_id, tipo, texto) values (new.id, 'status',
        case new.status when 'Concluído' then 'Chamado finalizado' || coalesce(': ' || new.resposta, '')
                        when 'Em atendimento' then 'Chamado em atendimento'
                        else 'Chamado reaberto' end);
    end if;
  end if;
  return new;
end $$;

-- 2) Notificações
create table if not exists notificacoes (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  chamado_id bigint references chamados(id) on delete cascade,
  tipo text not null,               -- novo | transferido | atualizado
  titulo text not null,
  texto text,
  lida boolean not null default false,
  enviada boolean not null default false,   -- já mostrada na barra de notificação do celular
  created_at timestamptz not null default now()
);
create index if not exists notificacoes_user on notificacoes (user_id, lida, created_at desc);
alter table notificacoes enable row level security;
create policy notif_ver on notificacoes for select to authenticated using (user_id = auth.uid());
create policy notif_marcar on notificacoes for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy notif_apagar on notificacoes for delete to authenticated using (user_id = auth.uid());
grant select, delete on notificacoes to authenticated;
grant update (lida, enviada) on notificacoes to authenticated;
alter publication supabase_realtime add table notificacoes;

-- Quem recebe: a cada registro no histórico do chamado
create or replace function chamado_notificar() returns trigger language plpgsql security definer set search_path = public as $$
declare
  ch chamados; num text; emp text; resumo text;
begin
  select * into ch from chamados where id = new.chamado_id;
  if not found then return new; end if;
  num := 'Nº ' || lpad(ch.id::text, 4, '0');
  select nome into emp from clientes where id = ch.cliente_id;
  resumo := left(coalesce(new.texto, case when cardinality(new.fotos) > 0 then 'Nova foto' else '' end), 140);

  if new.tipo = 'abertura' then
    -- chamado novo: todos os técnicos e administradores (menos quem abriu)
    insert into notificacoes (user_id, chamado_id, tipo, titulo, texto)
    select u.user_id, ch.id, 'novo', 'Novo chamado ' || num, coalesce(emp, '') || ' · ' || ch.tipo || coalesce(' · ' || nullif(resumo, ''), '')
    from usuarios u where u.ativo and u.papel in ('admin', 'tecnico') and u.user_id is distinct from new.autor_id;

  elsif new.tipo = 'atendente' then
    -- transferido / assumido por outra pessoa: avisa o novo responsável
    if ch.atendente_id is not null and ch.atendente_id is distinct from new.autor_id then
      insert into notificacoes (user_id, chamado_id, tipo, titulo, texto)
      values (ch.atendente_id, ch.id, 'transferido', 'Chamado ' || num || ' transferido para você',
              coalesce(emp, '') || coalesce(' · por ' || new.autor_nome, ''));
    end if;

  elsif ch.atendente_id is not null then
    -- atualização (anotação, foto, status) feita por outra pessoa: avisa o responsável
    if ch.atendente_id is distinct from new.autor_id then
      insert into notificacoes (user_id, chamado_id, tipo, titulo, texto)
      values (ch.atendente_id, ch.id, 'atualizado', 'Chamado ' || num || ' atualizado',
              coalesce(new.autor_nome || ': ', '') || coalesce(nullif(resumo, ''), coalesce(emp, '')));
    end if;

  elsif new.autor_papel = 'cliente' then
    -- cliente escreveu num chamado ainda sem técnico: avisa a equipe
    insert into notificacoes (user_id, chamado_id, tipo, titulo, texto)
    select u.user_id, ch.id, 'atualizado', 'Chamado ' || num || ' atualizado pelo cliente', coalesce(emp, '') || coalesce(': ' || nullif(resumo, ''), '')
    from usuarios u where u.ativo and u.papel in ('admin', 'tecnico');
  end if;
  return new;
end $$;
drop trigger if exists chamado_notificar on chamado_eventos;
create trigger chamado_notificar after insert on chamado_eventos for each row execute function chamado_notificar();

-- 3) Celulares (APK): o app recebe um código próprio do aparelho para buscar as notificações
--    com o app fechado, sem usar a senha nem o login do técnico.
create table if not exists dispositivos (
  token text primary key,
  user_id uuid not null,
  criado_em timestamptz not null default now(),
  visto_em timestamptz
);
alter table dispositivos enable row level security;   -- sem políticas: ninguém lê direto, só pelas funções abaixo

create or replace function registrar_dispositivo() returns text language plpgsql security definer set search_path = public, extensions as $$
declare t text;
begin
  if not eh_equipe() then raise exception 'Somente técnicos'; end if;
  t := encode(gen_random_bytes(32), 'hex');
  insert into dispositivos (token, user_id) values (t, auth.uid());
  return t;
end $$;
revoke all on function registrar_dispositivo() from public, anon;
grant execute on function registrar_dispositivo() to authenticated;

create or replace function remover_dispositivo(p_token text) returns void language sql security definer set search_path = public as $$
  delete from dispositivos where token = p_token;
$$;
revoke all on function remover_dispositivo(text) from public;
grant execute on function remover_dispositivo(text) to anon, authenticated;

-- chamada pelo celular a cada ~15 min: devolve as notificações ainda não mostradas e marca como mostradas
create or replace function notificacoes_pendentes(p_token text) returns table (id bigint, chamado_id bigint, titulo text, texto text)
language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  select d.user_id into u from dispositivos d where d.token = p_token;
  if u is null or length(p_token) < 64 then return; end if;
  update dispositivos set visto_em = now() where token = p_token;
  return query
    update notificacoes n set enviada = true
    where n.user_id = u and not n.enviada and not n.lida and n.created_at > now() - interval '2 days'
    returning n.id, n.chamado_id, n.titulo, n.texto;
end $$;
revoke all on function notificacoes_pendentes(text) from public;
grant execute on function notificacoes_pendentes(text) to anon, authenticated;
