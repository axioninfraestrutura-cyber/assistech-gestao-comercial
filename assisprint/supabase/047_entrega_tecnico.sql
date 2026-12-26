-- 047: técnico da Assistech também pode levar entrega de toner
-- O perfil "Técnico Assistech" ganha a permissão de fazer entregas (recebe a rota no aplicativo).
-- O técnico terceirizado nunca aparece para receber rota, mesmo que alguém marque a permissão nele.
update perfis set permissoes = coalesce(permissoes, '{}'::jsonb) || '{"entregas.fazer": true}'::jsonb where chave = 'tecnico';

drop function if exists logistica_motoristas();
create function logistica_motoristas() returns table (user_id uuid, nome text, papel text, perfil text)
  language sql stable security definer set search_path = public as $$
  select u.user_id, u.nome, u.papel, pf.nome from usuarios u join perfis pf on pf.chave = u.papel
  where u.ativo and pf.tipo in ('tecnico', 'equipe') and u.papel <> 'terceirizado' and (pode('logistica.ver') or pode('logistica.rotas'))
    and coalesce((u.permissoes ->> 'entregas.fazer')::boolean, (pf.permissoes ->> 'entregas.fazer')::boolean, false)
  order by (u.papel = 'motorista') desc, u.nome $$;
grant execute on function logistica_motoristas() to authenticated;
