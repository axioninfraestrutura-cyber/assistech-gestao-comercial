-- AssisPrint 050: andamento da entrega para o cliente
--   1) quando a Logística monta a rota (ou inclui o pedido numa rota): "Entrega programada · previsão: ainda hoje"
--   2) quando chega a vez do cliente (o motorista saiu e ele é o primeiro, ou terminou a entrega anterior): "o motorista está a caminho"
--   3) o chamado do cliente só mostra o mapa com o motorista na vez dele; antes disso, quantas entregas faltam antes da sua
--      (a localização do motorista nem é enviada para quem ainda não é a vez, para não mostrar onde estão os outros clientes)
-- Os avisos entram no histórico do chamado (tipo entrega) e o cliente recebe a notificação "Entrega do chamado Nº ...".

-- previsão em palavras, pela data (hora de Manaus)
create or replace function entrega_previsao(d timestamptz) returns text language sql stable as $$
  select case when (d at time zone 'America/Manaus')::date <= (now() at time zone 'America/Manaus')::date then 'ainda hoje'
              when (d at time zone 'America/Manaus')::date = (now() at time zone 'America/Manaus')::date + 1 then 'amanhã'
              else 'em ' || to_char(d at time zone 'America/Manaus', 'DD/MM') end $$;

-- 1) pedido entrou numa rota: avisa uma vez por rota (alterar a rota não repete o aviso)
create or replace function rota_parada_programada() returns trigger language plpgsql security definer set search_path = public as $$
declare r rotas;
begin
  if new.status <> 'pendente' then return null; end if;
  select * into r from rotas where id = new.rota_id;
  if not found or r.status not in ('planejada', 'em_andamento') then return null; end if;
  if exists (select 1 from chamado_eventos ev where ev.chamado_id = new.chamado_id and ev.tipo = 'entrega' and ev.texto like 'Entrega programada%' and ev.created_at >= r.criado_em) then return null; end if;
  insert into chamado_eventos (chamado_id, tipo, texto) values (new.chamado_id, 'entrega',
    'Entrega programada · previsão: ' || entrega_previsao(r.criado_em) || '. O seu toner entrou na rota de entrega'
    || coalesce(' de ' || nullif(r.motorista_nome, ''), '') || case when r.status = 'em_andamento' then ', que já está na rua.' else '.' end
    || ' Avisamos quando o motorista estiver a caminho de você.');
  return null;
exception when others then raise warning 'rota_parada_programada: %', sqlerrm; return null;
end $$;
drop trigger if exists rota_parada_programada on rota_paradas;
create trigger rota_parada_programada after insert on rota_paradas for each row execute function rota_parada_programada();

-- 2) a vez do cliente: avisa o primeiro pedido que falta na rota em andamento (uma vez por rota)
create or replace function entrega_avisar_vez(p_rota bigint) returns void language plpgsql security definer set search_path = public as $$
declare r rotas; p rota_paradas;
begin
  select * into r from rotas where id = p_rota;
  if not found or r.status <> 'em_andamento' then return; end if;
  select * into p from rota_paradas where rota_id = r.id and status = 'pendente' order by ordem limit 1;
  if not found then return; end if;
  if exists (select 1 from chamado_eventos ev where ev.chamado_id = p.chamado_id and ev.tipo = 'entrega' and ev.texto like 'A caminho%' and ev.created_at >= coalesce(r.iniciada_em, r.criado_em)) then return; end if;
  insert into chamado_eventos (chamado_id, tipo, texto) values (p.chamado_id, 'entrega',
    'A caminho: ' || coalesce(nullif(r.motorista_nome, ''), 'o motorista') || ' está indo fazer a sua entrega agora. A sua é a próxima: acompanhe no mapa do chamado.');
end $$;
revoke all on function entrega_avisar_vez(bigint) from public, anon, authenticated;

create or replace function entrega_iniciar(p_rota bigint, p_ordem bigint[] default null, p_geometria jsonb default null, p_distancia int default null, p_duracao int default null)
returns void language plpgsql security definer set search_path = public as $$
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
    i := 0;
    for p in select x.chamado_id, x.ordem from rota_paradas x where x.rota_id = r.id and x.status = 'pendente' order by x.ordem loop
      i := i + 1;
      if i > 1 then
        insert into chamado_eventos (chamado_id, tipo, texto) values (p.chamado_id, 'entrega',
          'Saiu para entrega · previsão: ainda hoje. ' || coalesce(nullif(r.motorista_nome, ''), 'O motorista') || ' saiu com o seu toner e tem '
          || (i - 1) || ' entrega(s) antes da sua. Avisamos quando ele estiver a caminho de você.');
      end if;
    end loop;
  end if;
  perform entrega_avisar_vez(r.id);
end $$;

create or replace function entrega_concluir(p_parada bigint, p_foto text, p_assinatura text, p_recebedor text, p_observacao text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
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
  if faltam = 0 then update rotas set status = 'concluida', concluida_em = now() where id = r.id;
  else perform entrega_avisar_vez(r.id); end if;
  return jsonb_build_object('faltam', faltam);
end $$;

-- o que o chamado do cliente mostra: localização do motorista só quando é a vez dele; previsão da entrega programada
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
  if r.status = 'planejada' then return jsonb_build_object('status', 'planejada', 'motorista', r.motorista_nome, 'previsao', r.criado_em); end if;
  select count(*) into antes from rota_paradas where rota_id = r.id and status = 'pendente' and ordem < p.ordem;
  if antes = 0 then
    select * into l from localizacoes where user_id = r.motorista_id;
    select nullif(u.foto_url, '') into foto from usuarios u where u.user_id = r.motorista_id;
  end if;
  return jsonb_build_object('status', 'a_caminho', 'motorista', r.motorista_nome, 'foto_motorista', foto, 'iniciada_em', r.iniciada_em, 'antes', antes,
    'destino', case when antes = 0 then jsonb_build_object('lat', p.lat, 'lng', p.lng, 'endereco', p.endereco) end,
    'local', case when l.user_id is not null then jsonb_build_object('lat', l.lat, 'lng', l.lng, 'atualizado_em', l.atualizado_em) end);
end $$;
create or replace function rota_editar(p_rota bigint, p_motorista uuid, p_modo text, p_distancia int, p_duracao int, p_geometria jsonb, p_paradas jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare r rotas; base int; mot usuarios;
begin
  if not pode('logistica.rotas') then raise exception 'Sem permissão para alterar rotas.'; end if;
  select * into r from rotas where id = p_rota for update;
  if not found or r.status not in ('planejada', 'em_andamento') then raise exception 'Esta rota já terminou ou foi cancelada e não pode mais ser alterada.'; end if;
  if jsonb_array_length(coalesce(p_paradas, '[]'::jsonb)) = 0 then raise exception 'A rota precisa de pelo menos um pedido. Para tirar todos, cancele a rota.'; end if;
  select * into mot from usuarios where user_id = p_motorista and ativo;
  if not found then raise exception 'Escolha quem vai levar.'; end if;
  if r.status = 'em_andamento' and p_motorista <> r.motorista_id then raise exception 'A rota já saiu para entrega: não dá para trocar quem leva.'; end if;
  delete from rota_paradas where rota_id = r.id and status = 'pendente';
  select coalesce(max(ordem), 0) into base from rota_paradas where rota_id = r.id;
  insert into rota_paradas (rota_id, chamado_id, ordem, cliente_id, filial_id, destino, endereco, lat, lng, prioridade)
  select r.id, (x ->> 'chamado_id')::bigint, base + t.n::int, (x ->> 'cliente_id')::bigint, nullif(x ->> 'filial_id', '')::bigint,
         x ->> 'destino', x ->> 'endereco', (x ->> 'lat')::float8, (x ->> 'lng')::float8, coalesce((x ->> 'prioridade')::boolean, false)
  from jsonb_array_elements(p_paradas) with ordinality t(x, n);
  update rotas set motorista_id = p_motorista, motorista_nome = mot.nome, modo = coalesce(p_modo, modo),
         distancia_m = p_distancia, duracao_s = p_duracao, geometria = p_geometria where id = r.id;
  -- avisa quem leva (aparece no aplicativo)
  insert into notificacoes (user_id, tipo, titulo, texto, link)
  values (p_motorista, 'aviso', 'Sua rota de entrega mudou',
          'A Logística alterou a sua rota: agora são ' || jsonb_array_length(p_paradas) || ' entrega(s) para fazer. Abra Entregas para ver a ordem nova.', '#/entregas');
  perform entrega_avisar_vez(r.id);
end $$;
revoke all on function rota_editar(bigint, uuid, text, int, int, jsonb, jsonb) from public, anon;
grant execute on function rota_editar(bigint, uuid, text, int, int, jsonb, jsonb) to authenticated;
