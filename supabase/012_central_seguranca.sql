-- 012: Central de Segurança (painel principal): resumo de segurança do banco principal, só para administradores
create or replace function seguranca_resumo() returns json
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not usuario_admin() then raise exception 'Só administradores veem a Central de Segurança.'; end if;
  return json_build_object(
    'gerado_em', now(),
    'banco', (select json_build_object(
      'tabelas', count(*),
      'sem_rls', coalesce(json_agg(c.relname order by c.relname) filter (where not c.relrowsecurity), '[]'),
      'rls_sem_politica', coalesce(json_agg(c.relname order by c.relname) filter (where c.relrowsecurity and not exists (select 1 from pg_policy p where p.polrelid = c.oid)), '[]'))
      from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'p')),
    'visoes_sem_invoker', coalesce((select json_agg(c.relname order by c.relname) from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'v' and not coalesce(c.reloptions::text[] && array['security_invoker=true', 'security_invoker=on'], false)), '[]'),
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
      'bloqueadas', count(*) filter (where u.banned_until > now() or p.aprovado is not true),
      'admins', count(*) filter (where p.papel = 'admin' and p.aprovado),
      'sem_entrar_90d', count(*) filter (where p.aprovado and (u.last_sign_in_at is null or u.last_sign_in_at < now() - interval '90 days')),
      'lista', coalesce(json_agg(json_build_object('nome', p.nome, 'email', u.email, 'papel', p.papel, 'ativo', p.aprovado is true,
                 'ultimo_login', u.last_sign_in_at, 'mfa', exists (select 1 from auth.mfa_factors f where f.user_id = u.id and f.status = 'verified'),
                 'sessoes', (select count(*) from auth.sessions s where s.user_id = u.id and (s.not_after is null or s.not_after > now()))))
               filter (where true), '[]'))
      from auth.users u left join perfis p on p.id = u.id),
    'sessoes', coalesce((select json_agg(x order by x.em desc) from (
        select s.created_at as em, coalesce(s.refreshed_at, s.updated_at) as uso, host(s.ip) as ip, s.user_agent, u.email, p.nome
        from auth.sessions s join auth.users u on u.id = s.user_id left join perfis p on p.id = u.id
        order by s.created_at desc limit 40) x), '[]'));
end $$;
revoke all on function seguranca_resumo() from public, anon;
grant execute on function seguranca_resumo() to authenticated;
