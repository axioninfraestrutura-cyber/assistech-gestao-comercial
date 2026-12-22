-- AssisPrint 030: Central de Segurança (painel principal do Sistema Assistech) e correções da verificação de segurança
-- 1) Funções de gatilho não podem ser chamadas pela API (só rodam como gatilho; o gatilho dispara mesmo sem EXECUTE)
do $$ declare f record; begin
  for f in select p.oid::regprocedure as fn from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.prorettype = 'trigger'::regtype loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.fn);
  end loop;
end $$;
-- 2) Funções que exigem login: fechadas para quem não entrou (continuam para usuários logados)
revoke execute on function tec_arquivo(text), tec_chamado(bigint), tec_ver_ativo(bigint), tec_ver_equip(bigint), eh_tecnico(),
  configurar_agente(bigint, boolean, text[], jsonb) from public, anon;
-- (ficam liberadas de propósito para quem não entrou: tem_admin = primeiro acesso; notificacoes_pendentes e
--  remover_dispositivo = aplicativo Android, identificado pelo token do aparelho)

-- 3) Tentativas recusadas dos agentes (chave desconhecida, computador bloqueado, token de outro computador)
create table if not exists agente_recusas (
  id bigint generated always as identity primary key,
  em timestamptz not null default now(),
  rota text, motivo text, ip text, maquina_id text, user_agent text
);
create index if not exists agente_recusas_em on agente_recusas (em desc);
alter table agente_recusas enable row level security;   -- sem políticas: só o servidor grava e a Central lê pela função abaixo

-- 4) Resumo para a Central de Segurança (só administradores)
create or replace function seguranca_resumo() returns json
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_pub text;
begin
  if not eh_admin() then raise exception 'Só administradores veem a Central de Segurança.'; end if;
  select versao into v_pub from agente_versoes where percentual > 0 order by string_to_array(versao, '.')::int[] desc limit 1;
  return json_build_object(
    'gerado_em', now(),
    'banco', (select json_build_object(
      'tabelas', count(*),
      'sem_rls', coalesce(json_agg(c.relname order by c.relname) filter (where not c.relrowsecurity), '[]'),
      'rls_sem_politica', coalesce(json_agg(c.relname order by c.relname) filter (where c.relrowsecurity and not exists (select 1 from pg_policy p where p.polrelid = c.oid)), '[]'))
      from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'p')),
    'funcoes', (select json_build_object(
      'definer', count(*),
      'publicas', coalesce(json_agg(p.proname order by p.proname) filter (where p.prorettype <> 'trigger'::regtype and has_function_privilege('anon', p.oid, 'EXECUTE')), '[]'),
      'gatilhos_expostos', coalesce(json_agg(p.proname order by p.proname) filter (where p.prorettype = 'trigger'::regtype and (has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE'))), '[]'),
      'sem_search_path', coalesce(json_agg(p.proname order by p.proname) filter (where not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) s where s like 'search_path=%')), '[]'))
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prosecdef),
    'buckets_publicos', coalesce((select json_agg(name order by name) from storage.buckets where public), '[]'),
    'acessos', (select json_build_object(
      'contas', count(*),
      'confirmadas', count(*) filter (where u.email_confirmed_at is not null),
      'com_mfa', count(*) filter (where exists (select 1 from auth.mfa_factors f where f.user_id = u.id and f.status = 'verified')),
      'bloqueadas', count(*) filter (where u.banned_until > now() or us.ativo is false),
      'admins', count(*) filter (where us.papel = 'admin' and us.ativo is not false),
      'sem_entrar_90d', count(*) filter (where us.ativo is not false and (u.last_sign_in_at is null or u.last_sign_in_at < now() - interval '90 days')),
      'lista', coalesce(json_agg(json_build_object('nome', us.nome, 'email', u.email, 'papel', us.papel, 'ativo', us.ativo is not false,
                 'ultimo_login', u.last_sign_in_at, 'mfa', exists (select 1 from auth.mfa_factors f where f.user_id = u.id and f.status = 'verified'),
                 'sessoes', (select count(*) from auth.sessions s where s.user_id = u.id and (s.not_after is null or s.not_after > now()))))
               filter (where true), '[]'))
      from auth.users u left join usuarios us on us.user_id = u.id),
    'sessoes', coalesce((select json_agg(x order by x.em desc) from (
        select s.created_at as em, coalesce(s.refreshed_at, s.updated_at) as uso, host(s.ip) as ip, s.user_agent, u.email, us.nome
        from auth.sessions s join auth.users u on u.id = s.user_id left join usuarios us on us.user_id = u.id
        order by s.created_at desc limit 40) x), '[]'),
    'agentes', json_build_object(
      'computadores', (select count(*) from agente_tokens),
      'ativos_24h', (select count(*) from agente_tokens where visto_em > now() - interval '24 hours' and bloqueado_em is null),
      'parados_3d', (select count(*) from agente_tokens where bloqueado_em is null and (visto_em is null or visto_em < now() - interval '3 days')),
      'bloqueados', (select count(*) from agente_tokens where bloqueado_em is not null),
      'versao_publicada', v_pub,
      'desatualizados', (select count(*) from agente_tokens where bloqueado_em is null and v_pub is not null and versao is not null
                           and versao ~ '^\d+(\.\d+)*$' and string_to_array(versao, '.')::int[] < string_to_array(v_pub, '.')::int[]),
      'por_versao', coalesce((select json_object_agg(coalesce(versao, '?'), n) from (select versao, count(*) n from agente_tokens where bloqueado_em is null group by versao) v), '{}'),
      'recusas_24h', (select count(*) from agente_recusas where em > now() - interval '24 hours'),
      'recusas', coalesce((select json_agg(r order by r.ultima desc) from (
          select ip, motivo, count(*) as vezes, min(em) as primeira, max(em) as ultima, max(user_agent) as user_agent
          from agente_recusas where em > now() - interval '7 days' group by ip, motivo order by max(em) desc limit 20) r), '[]'),
      'eventos', coalesce((select json_agg(e order by e.em desc) from (
          select ev.em, ev.acao, ev.maquina, ev.ip, c.nome as cliente from agente_eventos ev left join clientes c on c.id = ev.cliente_id
          order by ev.em desc limit 30) e), '[]')),
    'versoes', coalesce((select json_agg(json_build_object('versao', versao, 'percentual', percentual, 'sha256', sha256,
                 'assinada', assinatura is not null and length(assinatura) > 100, 'publicado_em', publicado_em)
               order by string_to_array(versao, '.')::int[] desc) from agente_versoes), '[]'));
end $$;
revoke all on function seguranca_resumo() from public, anon;
grant execute on function seguranca_resumo() to authenticated;
