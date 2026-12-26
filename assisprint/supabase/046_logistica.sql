-- AssisPrint 046: Logística — entregas de toner em rota, com mapa, GPS do motorista e comprovante de entrega
--   * A tela Logística junta os pedidos de toner abertos; quem cuida (permissão logistica.rotas) marca a prioridade de entrega,
--     escolhe os pedidos e o motorista e coloca em rota (mais rápida ou começando pela prioridade).
--   * O motorista (perfil "Motorista", no aplicativo) vê as entregas na ordem, toca em Começar entrega (o chamado do cliente
--     é atualizado e o cliente passa a ver no mapa onde o motorista está), abre o mapa para ir até cada endereço e finaliza
--     cada entrega com uma foto e a assinatura de quem recebeu (o chamado de toner é finalizado com o comprovante).
--   * O aplicativo manda a localização do motorista e dos técnicos (localizacoes); a Logística vê todos no mapa.
--   * O endereço de cada empresa/filial vira ponto no mapa uma vez (OpenStreetMap) e fica guardado (lat, lng).

-- ---------- perfil e permissões ----------
insert into perfis (chave, nome, descricao, tipo, sistema, ordem, permissoes)
values ('motorista', 'Motorista', 'Faz as entregas de toner pelo aplicativo: segue a rota, abre o mapa e finaliza cada entrega com foto e assinatura.',
        'tecnico', true, 12, '{"entregas.fazer": true}')
on conflict (chave) do nothing;

-- ---------- endereço no mapa e prioridade ----------
alter table clientes add column if not exists lat double precision, add column if not exists lng double precision,
  add column if not exists geo_endereco text, add column if not exists geo_em timestamptz;
alter table filiais add column if not exists lat double precision, add column if not exists lng double precision,
  add column if not exists geo_endereco text, add column if not exists geo_em timestamptz;
alter table chamados add column if not exists prioridade_entrega boolean not null default false;

-- ---------- rotas, paradas e localização ----------
create table if not exists rotas (
  id bigserial primary key,
  motorista_id uuid not null references usuarios(user_id),
  motorista_nome text,
  status text not null default 'planejada' check (status in ('planejada', 'em_andamento', 'concluida', 'cancelada')),
  modo text not null default 'rapida' check (modo in ('rapida', 'prioridade')),
  distancia_m int, duracao_s int, geometria jsonb,
  criado_por uuid default auth.uid(), criado_por_nome text,
  criado_em timestamptz not null default now(), iniciada_em timestamptz, concluida_em timestamptz
);
create table if not exists rota_paradas (
  id bigserial primary key,
  rota_id bigint not null references rotas(id) on delete cascade,
  chamado_id bigint not null references chamados(id) on delete cascade,
  ordem int not null,
  cliente_id bigint references clientes(id) on delete set null,
  filial_id bigint references filiais(id) on delete set null,
  destino text, endereco text, lat double precision, lng double precision,
  prioridade boolean not null default false,
  status text not null default 'pendente' check (status in ('pendente', 'entregue')),
  entregue_em timestamptz, recebedor text, foto text, assinatura text, observacao text
);
create index if not exists rota_paradas_rota on rota_paradas (rota_id, ordem);
create index if not exists rota_paradas_chamado on rota_paradas (chamado_id);
-- um pedido só fica numa rota ativa de cada vez
create or replace function rota_parada_unica() returns trigger language plpgsql as $$
begin
  if exists (select 1 from rota_paradas p join rotas r on r.id = p.rota_id
             where p.chamado_id = new.chamado_id and p.id <> coalesce(new.id, -1) and p.status = 'pendente' and r.status in ('planejada', 'em_andamento')) then
    raise exception 'O pedido Nº % já está em outra rota.', lpad(new.chamado_id::text, 4, '0');
  end if;
  return new;
end $$;
drop trigger if exists rota_parada_unica on rota_paradas;
create trigger rota_parada_unica before insert on rota_paradas for each row execute function rota_parada_unica();

create table if not exists localizacoes (
  user_id uuid primary key references usuarios(user_id) on delete cascade,
  lat double precision not null, lng double precision not null,
  precisao real, velocidade real, origem text,
  atualizado_em timestamptz not null default now()
);

alter table rotas enable row level security;
alter table rota_paradas enable row level security;
alter table localizacoes enable row level security;
revoke all on rotas, rota_paradas, localizacoes from anon;
grant select, insert, update, delete on rotas, rota_paradas to authenticated;
grant select on localizacoes to authenticated;
grant usage on sequence rotas_id_seq, rota_paradas_id_seq to authenticated;
drop policy if exists rt_ver on rotas; drop policy if exists rt_editar on rotas;
create policy rt_ver on rotas for select to authenticated using (pode('logistica.ver') or pode('logistica.rotas') or motorista_id = auth.uid());
create policy rt_editar on rotas for all to authenticated using (pode('logistica.rotas')) with check (pode('logistica.rotas'));
drop policy if exists rp_ver on rota_paradas; drop policy if exists rp_editar on rota_paradas;
create policy rp_ver on rota_paradas for select to authenticated
  using (pode('logistica.ver') or pode('logistica.rotas') or exists (select 1 from rotas r where r.id = rota_id and r.motorista_id = auth.uid()));
create policy rp_editar on rota_paradas for all to authenticated using (pode('logistica.rotas')) with check (pode('logistica.rotas'));
drop policy if exists lc_ver on localizacoes;
create policy lc_ver on localizacoes for select to authenticated using (pode('logistica.ver') or pode('logistica.rotas') or user_id = auth.uid());

-- prioridade de entrega: só quem cuida da logística marca (o resto do chamado segue as regras de antes)
create or replace function chamado_guarda_prioridade() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.prioridade_entrega is distinct from old.prioridade_entrega and auth.uid() is not null and not (eh_admin() or pode('logistica.rotas')) then
    raise exception 'Só a logística marca a prioridade de entrega.';
  end if;
  return new;
end $$;
drop trigger if exists chamado_guarda_prioridade on chamados;
create trigger chamado_guarda_prioridade before update of prioridade_entrega on chamados for each row execute function chamado_guarda_prioridade();

-- ---------- funções da logística ----------
-- marca ou tira a prioridade de vários pedidos
create or replace function logistica_prioridade(p_ids bigint[], p_ligar boolean) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not (eh_admin() or pode('logistica.rotas')) then raise exception 'Sem permissão para marcar a prioridade de entrega.'; end if;
  update chamados set prioridade_entrega = coalesce(p_ligar, false) where id = any(p_ids) and tipo = 'Toner';
  get diagnostics n = row_count; return n;
end $$;

-- guarda o ponto no mapa do endereço de uma empresa ou filial (calculado na tela pelo OpenStreetMap)
create or replace function geo_guardar(p_tipo text, p_id bigint, p_lat double precision, p_lng double precision, p_endereco text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (eh_admin() or pode('logistica.rotas')) then raise exception 'Sem permissão.'; end if;
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then raise exception 'Ponto inválido.'; end if;
  if p_tipo = 'filial' then update filiais set lat = p_lat, lng = p_lng, geo_endereco = left(p_endereco, 300), geo_em = now() where id = p_id;
  elsif p_tipo = 'cliente' then update clientes set lat = p_lat, lng = p_lng, geo_endereco = left(p_endereco, 300), geo_em = now() where id = p_id;
  else raise exception 'Tipo inválido.'; end if;
end $$;

-- pessoas que podem receber uma rota (perfil com a permissão entregas.fazer)
create or replace function logistica_motoristas() returns table (user_id uuid, nome text, papel text)
language sql stable security definer set search_path = public as $$
  select u.user_id, u.nome, u.papel from usuarios u join perfis pf on pf.chave = u.papel
  where u.ativo and pf.tipo in ('tecnico', 'equipe') and (pode('logistica.ver') or pode('logistica.rotas'))
    and coalesce((u.permissoes ->> 'entregas.fazer')::boolean, (pf.permissoes ->> 'entregas.fazer')::boolean, false)
  order by u.nome $$;

-- pedidos de toner abertos, com o endereço de entrega (filial da impressora ou a empresa) e se já estão numa rota
create or replace function logistica_pedidos() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by x->>'created_at'), '[]'::jsonb) from (
    select jsonb_build_object(
      'id', ch.id, 'created_at', ch.created_at, 'status', ch.status, 'toner', ch.toner, 'prioridade', ch.prioridade_entrega, 'descricao', ch.descricao,
      'cliente_id', c.id, 'empresa', c.nome, 'impressora', coalesce(nullif(e.apelido, ''), e.modelo), 'setor', e.setor,
      'contato', coalesce(ch.contato_nome, ch.solicitante), 'telefone', coalesce(ch.contato_telefone, c.telefone), 'atendente', ch.atendente_nome,
      'filial_id', case when f.id is not null and coalesce(f.logradouro, f.endereco, '') <> '' then f.id end,
      'destino', case when f.id is not null and coalesce(f.logradouro, f.endereco, '') <> '' then c.nome || ' · ' || f.nome else c.nome end,
      'end', case when f.id is not null and coalesce(f.logradouro, f.endereco, '') <> ''
        then jsonb_build_object('logradouro', f.logradouro, 'numero', f.numero, 'bairro', f.bairro, 'cidade', f.cidade, 'uf', f.uf, 'cep', f.cep, 'texto', f.endereco,
          'lat', f.lat, 'lng', f.lng, 'geo_endereco', f.geo_endereco)
        else jsonb_build_object('logradouro', c.logradouro, 'numero', c.numero, 'bairro', c.bairro, 'cidade', c.cidade, 'uf', c.uf, 'cep', c.cep, 'texto', c.endereco,
          'lat', c.lat, 'lng', c.lng, 'geo_endereco', c.geo_endereco) end,
      'rota', (select jsonb_build_object('id', r.id, 'status', r.status, 'motorista', r.motorista_nome) from rota_paradas p join rotas r on r.id = p.rota_id
               where p.chamado_id = ch.id and p.status = 'pendente' and r.status in ('planejada', 'em_andamento') limit 1)) x
    from chamados ch join clientes c on c.id = ch.cliente_id
    left join equipamentos e on e.id = ch.equipamento_id left join filiais f on f.id = e.filial_id
    where ch.tipo = 'Toner' and ch.status <> 'Concluído' and (pode('logistica.ver') or pode('logistica.rotas'))) t $$;

-- todos com localização recente (motoristas e técnicos) para o mapa da logística
create or replace function logistica_localizacoes() returns table (user_id uuid, nome text, papel text, lat double precision, lng double precision,
  precisao real, atualizado_em timestamptz, rota_id bigint, rota_status text)
language sql stable security definer set search_path = public as $$
  select l.user_id, u.nome, u.papel, l.lat, l.lng, l.precisao, l.atualizado_em,
         (select r.id from rotas r where r.motorista_id = l.user_id and r.status = 'em_andamento' order by r.iniciada_em desc limit 1),
         (select r.status from rotas r where r.motorista_id = l.user_id and r.status = 'em_andamento' order by r.iniciada_em desc limit 1)
  from localizacoes l join usuarios u on u.user_id = l.user_id
  where (pode('logistica.ver') or pode('logistica.rotas')) and u.ativo and l.atualizado_em > now() - interval '12 hours' $$;

-- ---------- localização enviada pelo aplicativo ----------
-- pelo serviço do Android (com o código do aparelho, sem senha) ...
create or replace function loc_enviar(p_token text, p_lat double precision, p_lng double precision, p_precisao real default null, p_velocidade real default null) returns boolean
language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  if length(coalesce(p_token, '')) < 64 then return false; end if;
  select d.user_id into u from dispositivos d where d.token = p_token;
  if u is null then return false; end if;
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then return true; end if;
  if not exists (select 1 from usuarios x join perfis pf on pf.chave = x.papel where x.user_id = u and x.ativo and pf.tipo in ('tecnico', 'equipe')) then return false; end if;
  insert into localizacoes (user_id, lat, lng, precisao, velocidade, origem, atualizado_em) values (u, p_lat, p_lng, p_precisao, p_velocidade, 'app', now())
  on conflict (user_id) do update set lat = excluded.lat, lng = excluded.lng, precisao = excluded.precisao, velocidade = excluded.velocidade, origem = 'app', atualizado_em = now();
  return true;
end $$;
-- ... ou pela tela do app (logado)
create or replace function loc_enviar_logado(p_lat double precision, p_lng double precision, p_precisao real default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not (eh_tecnico() or eh_equipe()) then return; end if;
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then return; end if;
  insert into localizacoes (user_id, lat, lng, precisao, origem, atualizado_em) values (auth.uid(), p_lat, p_lng, p_precisao, 'tela', now())
  on conflict (user_id) do update set lat = excluded.lat, lng = excluded.lng, precisao = excluded.precisao, origem = 'tela', atualizado_em = now();
end $$;

-- ---------- motorista ----------
-- as rotas do motorista (planejadas e em andamento) com as paradas na ordem e os dados de cada pedido
create or replace function minhas_entregas() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'status', r.status, 'modo', r.modo, 'distancia_m', r.distancia_m, 'duracao_s', r.duracao_s, 'geometria', r.geometria,
      'criado_em', r.criado_em, 'iniciada_em', r.iniciada_em,
      'paradas', (select coalesce(jsonb_agg(jsonb_build_object(
          'id', p.id, 'ordem', p.ordem, 'status', p.status, 'prioridade', p.prioridade, 'chamado_id', p.chamado_id,
          'destino', p.destino, 'endereco', p.endereco, 'lat', p.lat, 'lng', p.lng, 'entregue_em', p.entregue_em, 'recebedor', p.recebedor,
          'cliente_id', p.cliente_id, 'empresa', c.nome, 'toner', ch.toner, 'descricao', ch.descricao,
          'contato', coalesce(ch.contato_nome, ch.solicitante), 'telefone', coalesce(ch.contato_telefone, c.telefone), 'whatsapp', ch.contato_whatsapp,
          'impressora', coalesce(nullif(e.apelido, ''), e.modelo), 'setor', e.setor) order by p.ordem), '[]'::jsonb)
        from rota_paradas p join chamados ch on ch.id = p.chamado_id left join clientes c on c.id = p.cliente_id left join equipamentos e on e.id = ch.equipamento_id
        where p.rota_id = r.id)) order by r.criado_em), '[]'::jsonb)
  from rotas r where r.motorista_id = auth.uid() and r.status in ('planejada', 'em_andamento') $$;

-- Começar entrega: a rota fica em andamento (na ordem refeita a partir de onde o motorista está, se mandada)
-- e o chamado de cada cliente é atualizado; o cliente passa a ver o motorista no mapa
create or replace function entrega_iniciar(p_rota bigint, p_ordem bigint[] default null, p_geometria jsonb default null,
  p_distancia int default null, p_duracao int default null) returns void
language plpgsql security definer set search_path = public as $$
declare r rotas; p record; i int := 0; pid bigint;
begin
  select * into r from rotas where id = p_rota for update;
  if not found or r.motorista_id is distinct from auth.uid() then raise exception 'Esta rota não é sua.'; end if;
  if r.status not in ('planejada', 'em_andamento') then raise exception 'Esta rota já foi encerrada.'; end if;
  if exists (select 1 from rotas x where x.motorista_id = auth.uid() and x.status = 'em_andamento' and x.id <> r.id) then
    raise exception 'Termine a rota que já está em andamento antes de começar outra.';
  end if;
  if p_ordem is not null then
    foreach pid in array p_ordem loop
      i := i + 1; update rota_paradas set ordem = i where id = pid and rota_id = r.id;
    end loop;
  end if;
  update rotas set status = 'em_andamento', iniciada_em = coalesce(iniciada_em, now()),
    geometria = coalesce(p_geometria, geometria), distancia_m = coalesce(p_distancia, distancia_m), duracao_s = coalesce(p_duracao, duracao_s)
  where id = r.id;
  if r.status = 'planejada' then
    for p in select x.chamado_id, x.ordem from rota_paradas x where x.rota_id = r.id and x.status = 'pendente' order by x.ordem loop
      insert into chamado_eventos (chamado_id, tipo, texto) values (p.chamado_id, 'entrega',
        'Saiu para entrega: ' || coalesce(r.motorista_nome, 'o motorista') || ' está a caminho. Acompanhe no mapa do chamado.');
    end loop;
  end if;
end $$;

-- Finalizar entrega: foto e assinatura de quem recebeu; o pedido de toner é finalizado com o comprovante
create or replace function entrega_concluir(p_parada bigint, p_foto text, p_assinatura text, p_recebedor text, p_observacao text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p rota_paradas; r rotas; ch chamados; quem text := trim(coalesce(p_recebedor, '')); faltam int;
begin
  select * into p from rota_paradas where id = p_parada for update;
  if not found then raise exception 'Entrega não encontrada.'; end if;
  select * into r from rotas where id = p.rota_id;
  if r.motorista_id is distinct from auth.uid() then raise exception 'Esta entrega não é sua.'; end if;
  if r.status <> 'em_andamento' then raise exception 'Toque em Começar entrega antes de finalizar.'; end if;
  if p.status = 'entregue' then raise exception 'Esta entrega já foi finalizada.'; end if;
  select * into ch from chamados where id = p.chamado_id;
  if coalesce(p_foto, '') = '' or split_part(p_foto, '/', 1) <> ch.cliente_id::text or split_part(p_foto, '/', 2) <> ch.id::text then raise exception 'Tire a foto da entrega.'; end if;
  if coalesce(p_assinatura, '') = '' or split_part(p_assinatura, '/', 2) <> ch.id::text then raise exception 'Colha a assinatura de quem recebeu.'; end if;
  if length(quem) < 3 then raise exception 'Informe o nome de quem recebeu.'; end if;
  update rota_paradas set status = 'entregue', entregue_em = now(), recebedor = quem, foto = p_foto, assinatura = p_assinatura, observacao = nullif(trim(coalesce(p_observacao, '')), '')
  where id = p.id;
  insert into chamado_eventos (chamado_id, tipo, texto, fotos) values (ch.id, 'entrega',
    'Entregue a ' || quem || ' por ' || coalesce(r.motorista_nome, 'motorista') || coalesce('. ' || nullif(trim(coalesce(p_observacao, '')), ''), ''), array[p_foto]);
  if ch.status <> 'Concluído' then
    perform set_config('ap.entrega', '1', true);
    update chamados set status = 'Concluído', concluido_em = now(), concluido_por = r.motorista_nome,
      resposta = 'Toner entregue a ' || quem || '.',
      encerramento = jsonb_build_object('entrega', true, 'rota_id', r.id, 'parada_id', p.id, 'fotos', jsonb_build_array(p_foto), 'videos', '[]'::jsonb,
        'assinatura', p_assinatura, 'assinante', quem, 'feito_em', now(), 'motorista', r.motorista_nome)
    where id = ch.id;
    perform set_config('ap.entrega', '', true);
  end if;
  select count(*) into faltam from rota_paradas where rota_id = r.id and status = 'pendente';
  if faltam = 0 then update rotas set status = 'concluida', concluida_em = now() where id = r.id; end if;
  return jsonb_build_object('faltam', faltam);
end $$;

-- ---------- cliente ----------
-- entrega do chamado: onde o motorista está (só com a rota em andamento) ou o comprovante (depois de entregue)
create or replace function entrega_do_chamado(p_chamado bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare ch chamados; p rota_paradas; r rotas; l localizacoes; antes int;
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
  return jsonb_build_object('status', 'a_caminho', 'motorista', r.motorista_nome, 'iniciada_em', r.iniciada_em, 'antes', antes,
    'destino', jsonb_build_object('lat', p.lat, 'lng', p.lng, 'endereco', p.endereco),
    'local', case when l.user_id is not null then jsonb_build_object('lat', l.lat, 'lng', l.lng, 'atualizado_em', l.atualizado_em) end);
end $$;

-- comprovante de entrega (tela para imprimir ou salvar em PDF)
create or replace function entrega_comprovante(p_parada bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare p rota_paradas; r rotas; ch chamados; c clientes;
begin
  select * into p from rota_paradas where id = p_parada;
  if not found or p.status <> 'entregue' then return null; end if;
  select * into ch from chamados where id = p.chamado_id;
  select * into r from rotas where id = p.rota_id;
  if not (eh_equipe() or ch.cliente_id = meu_cliente() or r.motorista_id = auth.uid()) then return null; end if;
  select * into c from clientes where id = ch.cliente_id;
  return jsonb_build_object('parada_id', p.id, 'chamado_id', ch.id, 'empresa', c.nome, 'cnpj', c.cnpj, 'destino', p.destino, 'endereco', p.endereco,
    'toner', ch.toner, 'descricao', ch.descricao, 'motorista', r.motorista_nome, 'entregue_em', p.entregue_em, 'recebedor', p.recebedor,
    'foto', p.foto, 'assinatura', p.assinatura, 'observacao', p.observacao, 'cliente_id', ch.cliente_id);
end $$;

-- ---------- arquivos da entrega (foto e assinatura) ----------
create or replace function entrega_arquivo(caminho text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from rota_paradas p join rotas r on r.id = p.rota_id
    where r.motorista_id = auth.uid() and split_part(caminho, '/', 2) = p.chamado_id::text and split_part(caminho, '/', 3) like 'entrega-%') $$;
drop policy if exists "chamados entrega enviar" on storage.objects;
create policy "chamados entrega enviar" on storage.objects for insert to authenticated with check (bucket_id = 'chamados' and entrega_arquivo(name));
drop policy if exists "chamados entrega ver" on storage.objects;
create policy "chamados entrega ver" on storage.objects for select to authenticated using (bucket_id = 'chamados' and entrega_arquivo(name));

-- ---------- histórico: tipo "entrega" e o título do aviso ao cliente ----------
alter table chamado_eventos drop constraint if exists chamado_eventos_tipo_check;
alter table chamado_eventos add constraint chamado_eventos_tipo_check check (tipo = any (array['abertura', 'nota', 'status', 'atendente', 'garantia', 'confirmacao', 'entrega']));

do $do$
declare def text; novo text;
begin
  -- aviso ao cliente: "Entrega do chamado Nº 0001" em vez de "Nova resposta no chamado"
  def := pg_get_functiondef('public.chamado_notificar_cliente'::regproc);
  if position('''entrega''' in def) = 0 then
    novo := replace(def, $q$else 'Nova resposta no chamado ' || num end;$q$,
      $q$when new.tipo = 'entrega' then 'Entrega do chamado ' || num
    else 'Nova resposta no chamado ' || num end;$q$);
    if novo = def then raise exception 'chamado_notificar_cliente mudou: não achei o título para trocar'; end if;
    execute novo;
  end if;
  -- guardas do chamado: a entrega finalizada pelo motorista (entrega_concluir) passa direto
  foreach novo in array array['chamado_guarda_tecnico', 'chamado_guarda_permissoes'] loop
    def := pg_get_functiondef(('public.' || novo)::regproc);
    if position('ap.entrega' in def) = 0 then
      def := regexp_replace(def, E'\nbegin\n', E'\nbegin\n  if coalesce(current_setting(''ap.entrega'', true), '''') = ''1'' then return new; end if;\n');
      if position('ap.entrega' in def) = 0 then raise exception '% mudou: não achei o começo para a entrega', novo; end if;
      execute def;
    end if;
  end loop;
end $do$;

revoke all on function logistica_prioridade(bigint[], boolean), logistica_pedidos(), geo_guardar(text, bigint, double precision, double precision, text), logistica_motoristas(),
  logistica_localizacoes(), loc_enviar_logado(double precision, double precision, real), minhas_entregas(),
  entrega_iniciar(bigint, bigint[], jsonb, int, int), entrega_concluir(bigint, text, text, text, text), entrega_do_chamado(bigint), entrega_comprovante(bigint),
  entrega_arquivo(text) from public, anon;
grant execute on function logistica_prioridade(bigint[], boolean), logistica_pedidos(), geo_guardar(text, bigint, double precision, double precision, text), logistica_motoristas(),
  logistica_localizacoes(), loc_enviar_logado(double precision, double precision, real), minhas_entregas(),
  entrega_iniciar(bigint, bigint[], jsonb, int, int), entrega_concluir(bigint, text, text, text, text), entrega_do_chamado(bigint), entrega_comprovante(bigint),
  entrega_arquivo(text) to authenticated;
-- o serviço do Android manda a localização com a chave pública e o código do aparelho (como os avisos)
revoke all on function loc_enviar(text, double precision, double precision, real, real) from public;
grant execute on function loc_enviar(text, double precision, double precision, real, real) to anon, authenticated;
