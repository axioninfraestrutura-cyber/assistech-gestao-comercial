-- AssisPrint 049: aviso de toner na hora em que chega a 20% e histórico de toner por impressora
--   1) toner chegou a 20% ou menos: a janela "Toner acabando" abre na próxima coleta do agente nos computadores com o aviso ligado
--      (uma vez por cartucho), além dos horários de sempre (10h e 16h). O limite de todas as impressoras passa a ser 20%.
--   2) cada troca de cartucho guarda o contador e o nível no fim: o histórico mostra quando foi colocado, quando foi trocado,
--      quantas páginas imprimiu e quanto rendeu perto da vida útil. Junto, os toners entregues (chamados de Toner concluídos).

alter table toner_cartuchos add column if not exists contador_fim bigint;
alter table toner_cartuchos add column if not exists pct_fim int;
alter table toner_cartuchos add column if not exists aviso_em timestamptz;

alter table equipamentos alter column limite_toner set default 20;
update equipamentos set limite_toner = 20 where limite_toner is distinct from 20;

-- a janela mostra as impressoras com toner em 20% ou menos (antes: só abaixo do limite)
create or replace function toner_tela(p_ativo bigint) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'ligado', a.aviso_toner_tela,
    'disparo', c.toner_aviso_em,
    'impressoras', coalesce((
      select json_agg(x order by x.menor, x.nome) from (
        select e.id, coalesce(nullif(e.apelido, ''), nullif(e.modelo, ''), 'Impressora') as nome, e.modelo, e.setor, e.ip, e.limite_toner as limite,
               min(s.percentual) as menor,
               json_agg(json_build_object('nome', s.nome, 'cor', s.cor, 'pct', s.percentual) order by s.percentual) as toners
        from equipamentos e join suprimentos s on s.equipamento_id = e.id
        where e.cliente_id = a.cliente_id and e.ativo and e.monitorar and e.alerta_toner
          and s.percentual is not null and s.percentual >= 0 and s.percentual <= e.limite_toner
          and s.nome !~* 'cilindro|drum|imaging|fotocondutor|photo ?conductor|\mopc\M|unidade de imagem|tambor'
        group by e.id) x), '[]'::json))
  from ativos a join clientes c on c.id = a.cliente_id
  where a.id = p_ativo and a.aviso_toner_tela;
$$;
revoke all on function toner_tela(bigint) from public, anon, authenticated;
grant execute on function toner_tela(bigint) to service_role;

create or replace function toner_automatico() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  e equipamentos; cli clientes; c toner_cartuchos;
  p int := new.percentual; p_old int; cont bigint; esp int; previsto numeric; ch_id bigint; num text; nome_eq text;
begin
  if p is null or p < 0 or new.nome ~* 'cilindro|drum|imaging|fotocondutor|photo ?conductor|\mopc\M|unidade de imagem|tambor' then return null; end if;
  if tg_op = 'UPDATE' then p_old := old.percentual; end if;
  select * into e from equipamentos where id = new.equipamento_id;
  if not found or e.ativo is false or e.monitorar is false then return null; end if;
  select * into cli from clientes where id = e.cliente_id;
  if not found or cli.ativo is false then return null; end if;
  -- toner colorido gasta nas páginas coloridas; o preto, em todas
  cont := case when new.cor in ('ciano', 'magenta', 'amarelo') and coalesce(e.contador_cor, 0) > 0 then e.contador_cor else e.contador_total end;
  nome_eq := coalesce(nullif(e.apelido, ''), e.modelo, 'Impressora') || coalesce(' (' || nullif(e.setor, '') || ')', '');

  select * into c from toner_cartuchos where equipamento_id = e.id and nome = new.nome and fim_em is null;
  -- troca de cartucho (ou primeira leitura): começa a acompanhar
  if not found or (p_old is not null and p_old >= 0 and p - p_old >= 30) then
    if found then update toner_cartuchos set fim_em = now(), pct_fim = p_old, contador_fim = cont where id = c.id; end if;
    insert into toner_cartuchos (equipamento_id, nome, cor, pct_inicio, contador_inicio)
    values (e.id, new.nome, new.cor, p, cont) returning * into c;
  end if;

  -- 0) chegou a 20% (ou ao limite da impressora): abre a janela "Toner acabando" na próxima coleta, uma vez por cartucho
  if p <= coalesce(e.limite_toner, 20) and c.aviso_em is null and e.alerta_toner is not false then
    update clientes set toner_aviso_em = now() where id = e.cliente_id;
    update toner_cartuchos set aviso_em = now() where id = c.id returning * into c;
  end if;

  -- 1) toner em 20% ou menos: chamado de Toner (um por cartucho, e só se não houver um aberto para a impressora)
  if p <= 20 and c.toner_chamado_id is null and e.alerta_toner is not false then
    select id into ch_id from chamados where equipamento_id = e.id and tipo = 'Toner' and status <> 'Concluído' limit 1;
    if ch_id is null then
      insert into chamados (cliente_id, equipamento_id, tipo, descricao, status, solicitante, toner)
      values (e.cliente_id, e.id, 'Toner', 'Aberto automaticamente pelo AssisPrint: ' || new.nome || ' em ' || p || '% na impressora ' || nome_eq || '.',
              'Aberto', 'AssisPrint (automático)',
              jsonb_build_object(coalesce(nullif(new.cor, ''), 'preto'), 1))
      returning id into ch_id;
      num := 'Nº ' || lpad(ch_id::text, 4, '0');
      insert into notificacoes (user_id, chamado_id, tipo, titulo, texto, link)
      select u, ch_id, 'chamado', 'Pedido de toner ' || num || ' aberto automaticamente',
             new.nome || ' em ' || p || '% na impressora ' || nome_eq || '. A Assistech já foi avisada.', '#/chamado?id=' || ch_id
      from usuarios_do_cliente(e.cliente_id, 'av_chamados') u;
    end if;
    update toner_cartuchos set toner_chamado_id = ch_id where id = c.id;
  end if;

  -- 2) toner baixo: rendeu quanto? bem menos que o esperado = manutenção (só com o início do cartucho conhecido)
  if p <= 10 and c.baixo_em is null then
    esp := vida_util_toner(e.modelo, coalesce(new.cor, 'preto'));
    update toner_cartuchos set baixo_em = now(), rendeu = case when contador_inicio is not null and cont is not null then cont - contador_inicio end, esperado = esp
    where id = c.id returning * into c;
    -- esperado até este nível: vida útil proporcional ao que o toner gastou desde o início do acompanhamento
    previsto := case when esp is not null and c.pct_inicio is not null and c.pct_inicio >= 80 then esp * (c.pct_inicio - p) / 100.0 end;
    if previsto is not null and c.rendeu is not null and c.rendeu >= 0 and c.rendeu < previsto * 0.3 and c.manut_chamado_id is null then
      select id into ch_id from chamados where equipamento_id = e.id and tipo = 'Manutenção' and status <> 'Concluído' limit 1;
      if ch_id is null then
        insert into chamados (cliente_id, equipamento_id, tipo, descricao, status, solicitante)
        values (e.cliente_id, e.id, 'Manutenção',
                'Aberto automaticamente pelo AssisPrint: o ' || new.nome || ' da impressora ' || nome_eq || ' chegou a ' || p || '% depois de '
                || c.rendeu || ' páginas, mas a vida útil dele é de ' || esp || ' páginas. A Assistech vai verificar a impressora.',
                'Aberto', 'AssisPrint (automático)')
        returning id into ch_id;
        num := 'Nº ' || lpad(ch_id::text, 4, '0');
        insert into notificacoes (user_id, chamado_id, tipo, titulo, texto, link)
        select u, ch_id, 'chamado', 'Chamado de manutenção ' || num || ' aberto automaticamente',
               'O toner da impressora ' || nome_eq || ' acabou antes do esperado. O chamado foi aberto automaticamente para a Assistech verificar.', '#/chamado?id=' || ch_id
        from usuarios_do_cliente(e.cliente_id, 'av_chamados') u;
      end if;
      update toner_cartuchos set manut_chamado_id = ch_id where id = c.id;
    end if;
  end if;
  return null;
exception when others then
  raise warning 'toner_automatico: %', sqlerrm;   -- nunca impede o agente de gravar os níveis
  return null;
end $$;
revoke all on function toner_automatico() from public, anon, authenticated;

-- histórico de toner da impressora: cartuchos acompanhados pelo agente e toners entregues pela Assistech
create or replace function toner_historico(p_equip bigint) returns json
language plpgsql stable security definer set search_path = public as $$
declare e equipamentos;
begin
  select * into e from equipamentos where id = p_equip;
  if not found or not (eh_equipe() or e.cliente_id = meu_cliente()) then return null; end if;
  return json_build_object(
    'cartuchos', coalesce((select json_agg(x order by x.instalado_em desc) from (
      select c.id, c.nome, c.cor, c.instalado_em, c.fim_em, c.pct_inicio, c.pct_fim, c.baixo_em, c.aviso_em,
             c.toner_chamado_id, c.manut_chamado_id,
             coalesce(c.contador_fim, case when c.cor in ('ciano', 'magenta', 'amarelo') and coalesce(e.contador_cor, 0) > 0 then e.contador_cor else e.contador_total end)
               - c.contador_inicio as paginas,
             coalesce(c.esperado, vida_util_toner(e.modelo, coalesce(c.cor, 'preto'))) as esperado,
             (select s.percentual from suprimentos s where s.equipamento_id = e.id and s.nome = c.nome) as pct_agora
      from toner_cartuchos c where c.equipamento_id = e.id) x), '[]'::json),
    'entregas', coalesce((select json_agg(y order by y.quando desc) from (
      select ch.id, ch.toner, coalesce(ch.concluido_em, ch.created_at) as quando, ch.status, ch.atendente_nome,
             (select p.recebedor from rota_paradas p where p.chamado_id = ch.id and p.status = 'entregue' order by p.id desc limit 1) as recebedor
      from chamados ch where ch.equipamento_id = e.id and ch.tipo = 'Toner' and ch.status = 'Concluído') y), '[]'::json));
end $$;
revoke all on function toner_historico(bigint) from public, anon;
grant execute on function toner_historico(bigint) to authenticated;

-- alterar uma rota (planejada ou em andamento): troca as paradas que faltam pela nova lista já na ordem calculada,
-- mantém as entregues, e grava quem leva, o modo, a distância, o tempo e o caminho. Tudo junto: ou muda tudo ou nada.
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
end $$;
revoke all on function rota_editar(bigint, uuid, text, int, int, jsonb, jsonb) from public, anon;
grant execute on function rota_editar(bigint, uuid, text, int, int, jsonb, jsonb) to authenticated;
