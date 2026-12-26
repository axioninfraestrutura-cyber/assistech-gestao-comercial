-- 048: foto do perfil de quem leva a entrega aparece no mapa (Logística, Rotas, Mapa ao vivo e o cliente acompanhando)
drop function if exists logistica_motoristas();
create function logistica_motoristas() returns table (user_id uuid, nome text, papel text, perfil text, foto_url text)
  language sql stable security definer set search_path = public as $$
  select u.user_id, u.nome, u.papel, pf.nome, nullif(u.foto_url, '') from usuarios u join perfis pf on pf.chave = u.papel
  where u.ativo and pf.tipo in ('tecnico', 'equipe') and u.papel <> 'terceirizado' and (pode('logistica.ver') or pode('logistica.rotas'))
    and coalesce((u.permissoes ->> 'entregas.fazer')::boolean, (pf.permissoes ->> 'entregas.fazer')::boolean, false)
  order by (u.papel = 'motorista') desc, u.nome $$;
revoke execute on function logistica_motoristas() from public, anon;
grant execute on function logistica_motoristas() to authenticated;

drop function if exists logistica_localizacoes();
create function logistica_localizacoes() returns table (user_id uuid, nome text, papel text, lat double precision, lng double precision,
  precisao real, atualizado_em timestamptz, rota_id bigint, rota_status text, foto_url text)
  language sql stable security definer set search_path = public as $$
  select l.user_id, u.nome, u.papel, l.lat, l.lng, l.precisao, l.atualizado_em,
         (select r.id from rotas r where r.motorista_id = l.user_id and r.status = 'em_andamento' order by r.iniciada_em desc limit 1),
         (select r.status from rotas r where r.motorista_id = l.user_id and r.status = 'em_andamento' order by r.iniciada_em desc limit 1),
         nullif(u.foto_url, '')
  from localizacoes l join usuarios u on u.user_id = l.user_id
  where (pode('logistica.ver') or pode('logistica.rotas')) and u.ativo and l.atualizado_em > now() - interval '12 hours' $$;
revoke execute on function logistica_localizacoes() from public, anon;
grant execute on function logistica_localizacoes() to authenticated;

create or replace function entrega_do_chamado(p_chamado bigint) returns jsonb
  language plpgsql stable security definer set search_path = public as $$
declare ch chamados; p rota_paradas; r rotas; l localizacoes; antes int; foto text;
begin
  select * into ch from chamados where id = p_chamado;
  if not found or not (eh_equipe() or ch.cliente_id = meu_cliente()) then return null; end if;
  select x.* into p from rota_paradas x join rotas y on y.id = x.rota_id
  where x.chamado_id = ch.id and (x.status = 'entregue' or y.status in ('planejada', 'em_andamento')) order by x.id desc limit 1;
  if not found then return null; end if;
  select * into r from rotas where id = p.rota_id;
  if p.status = 'entregue' then
    return jsonb_build_object('status', 'entregue', 'entregue_em', p.entregue_em, 'recebedor', p.recebedor, 'motorista', r.motorista_nome,
      'foto', p.foto, 'assinatura', p.assinatura, 'parada_id', p.id);
  end if;
  if r.status = 'planejada' then return jsonb_build_object('status', 'planejada', 'motorista', r.motorista_nome); end if;
  select count(*) into antes from rota_paradas where rota_id = r.id and status = 'pendente' and ordem < p.ordem;
  select * into l from localizacoes where user_id = r.motorista_id;
  select nullif(u.foto_url, '') into foto from usuarios u where u.user_id = r.motorista_id;
  return jsonb_build_object('status', 'a_caminho', 'motorista', r.motorista_nome, 'foto_motorista', foto, 'iniciada_em', r.iniciada_em, 'antes', antes,
    'destino', jsonb_build_object('lat', p.lat, 'lng', p.lng, 'endereco', p.endereco),
    'local', case when l.user_id is not null then jsonb_build_object('lat', l.lat, 'lng', l.lng, 'atualizado_em', l.atualizado_em) end);
end $$;
