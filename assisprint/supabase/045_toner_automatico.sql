-- AssisPrint 045: chamados automáticos pelo nível de toner que o agente lê a cada 15 minutos
--   1) toner chegou a 20% ou menos: abre o chamado de Toner da impressora (se não houver um aberto) e avisa o cliente;
--   2) toner ficou baixo (10% ou menos) tendo rendido menos de 30% do esperado pela vida útil cadastrada no Estoque:
--      abre um chamado de Manutenção e avisa o cliente que foi aberto automaticamente para a Assistech verificar.
-- Para saber quanto o toner rendeu, cada cartucho é acompanhado desde a troca (nível que sobe 30 pontos ou mais):
-- guarda o contador da impressora na troca e compara com o contador quando o toner fica baixo.

create table if not exists toner_cartuchos (
  id bigserial primary key,
  equipamento_id bigint not null references equipamentos(id) on delete cascade,
  nome text not null,
  cor text,
  instalado_em timestamptz not null default now(),
  pct_inicio int,
  contador_inicio bigint,
  baixo_em timestamptz,
  rendeu bigint,
  esperado int,
  toner_chamado_id bigint references chamados(id) on delete set null,
  manut_chamado_id bigint references chamados(id) on delete set null,
  fim_em timestamptz
);
create unique index if not exists toner_cartuchos_atual on toner_cartuchos (equipamento_id, nome) where fim_em is null;
alter table toner_cartuchos enable row level security;
revoke all on toner_cartuchos from anon;
grant select on toner_cartuchos to authenticated;
drop policy if exists tc_ver on toner_cartuchos;
create policy tc_ver on toner_cartuchos for select to authenticated using (pode('toner.ver'));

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
    if found then update toner_cartuchos set fim_em = now() where id = c.id; end if;
    insert into toner_cartuchos (equipamento_id, nome, cor, pct_inicio, contador_inicio)
    values (e.id, new.nome, new.cor, p, cont) returning * into c;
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
drop trigger if exists toner_automatico on suprimentos;
create trigger toner_automatico after insert or update of percentual on suprimentos for each row execute function toner_automatico();
