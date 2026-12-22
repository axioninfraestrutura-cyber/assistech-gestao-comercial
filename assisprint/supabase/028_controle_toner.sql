-- AssisPrint — Controle de toner (tela "Toner" da equipe Assistech)
-- Lista de todas as impressoras com o nível de cada toner; para cada uma, até quanto % avisar e ligar/desligar o aviso.
-- Botão "Avisar toner baixo agora": confere as impressoras abaixo do limite e manda o aviso de toner baixo que já existe
-- (sino dos usuários do cliente que recebem avisos de toner e da equipe que vê impressoras).
-- Permissões novas: toner.ver (ver a tela) e toner.alertas (alterar limites e avisos, disparar o aviso).

-- 1) Perfis padrão: suporte e compras já começam com a tela liberada (o administrador ajusta na matriz)
update perfis set permissoes = permissoes || '{"toner.ver": true, "toner.alertas": true}'::jsonb
where cliente_id is null and chave in ('suporte', 'compras');

-- 2) Regra da impressora: limite e aviso de toner também podem ser mudados por quem tem toner.alertas
create or replace function public.equipamentos_guarda()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  precos text[] := array['valor_mensal','valor_pagina_pb','valor_pagina_cor','valor_pagina_a3_pb','valor_pagina_a3_cor'];
  conts text[] := array['contador_total','contador_pb','contador_cor','contador_a3_pb','contador_a3_cor','ultima_leitura_em'];
  avisos text[] := array['alerta_toner','limite_toner'];
  a jsonb; b jsonb := to_jsonb(new); k text; mp boolean := false; mc boolean := false; mo boolean := false; ma boolean := false;
begin
  if auth.uid() is null or eh_admin() then return new; end if;
  if tg_op = 'INSERT' then
    if not pode('equipamentos.editar') then raise exception 'Sem permissão para cadastrar impressoras.'; end if;
    if not pode('contratos.editar') and (coalesce(new.valor_mensal, 0) <> 0 or new.valor_pagina_pb is not null or new.valor_pagina_cor is not null
       or new.valor_pagina_a3_pb is not null or new.valor_pagina_a3_cor is not null) then
      raise exception 'Sem permissão para definir os valores da impressora.';
    end if;
    return new;
  end if;
  a := to_jsonb(old);
  for k in select jsonb_object_keys(b) loop
    if a -> k is distinct from b -> k then
      if k = any(precos) then mp := true; elsif k = any(conts) then mc := true; elsif k = any(avisos) then ma := true; else mo := true; end if;
    end if;
  end loop;
  if mp and not pode('contratos.editar') then raise exception 'Sem permissão para alterar os valores da impressora.'; end if;
  if mo and not pode('equipamentos.editar') then raise exception 'Sem permissão para editar a impressora.'; end if;
  if mc and not (pode('leituras.lancar') or pode('equipamentos.editar')) then raise exception 'Sem permissão para lançar contadores.'; end if;
  if ma and not (pode('equipamentos.editar') or pode('toner.alertas')) then raise exception 'Sem permissão para alterar os avisos de toner.'; end if;
  return new;
end $$;

-- 3) Limite (%) e aviso ligado/desligado de várias impressoras de uma vez
create or replace function public.toner_configurar(ids bigint[], alerta boolean default null, limite int default null)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not pode('toner.alertas') then raise exception 'Sem permissão para alterar os avisos de toner.'; end if;
  if limite is not null and (limite < 1 or limite > 50) then raise exception 'O aviso de toner vai de 1%% a 50%%.'; end if;
  if alerta is null and limite is null then return 0; end if;
  update equipamentos set alerta_toner = coalesce(alerta, alerta_toner), limite_toner = coalesce(limite, limite_toner)
  where id = any(ids);
  get diagnostics n = row_count;
  return n;
end $$;

-- 4) Avisar agora: para cada toner abaixo do limite da impressora, abre (ou reabre, como lembrete) o alerta de toner baixo.
--    O gatilho alerta_notificar_cliente manda a notificação, como na coleta do agente.
--    Avisos de % que não valem mais (limite mudou ou aviso desligado) são fechados.
create or replace function public.toner_avisar(ids bigint[])
returns json language plpgsql security definer set search_path = public as $$
declare r record; msg text; a_id bigint; novos int := 0; lembretes int := 0; resolvidos int := 0; imps int := 0;
begin
  if not pode('toner.alertas') then raise exception 'Sem permissão para disparar avisos de toner.'; end if;
  for r in
    select e.id, e.limite_toner as lim, s.nome
    from equipamentos e join suprimentos s on s.equipamento_id = e.id
    where e.id = any(ids) and e.ativo and e.monitorar and e.alerta_toner
      and s.percentual is not null and s.percentual >= 0 and s.percentual < e.limite_toner
      and s.nome !~* 'cilindro|drum|imaging|fotocondutor|photo ?conductor|\mopc\M|unidade de imagem|tambor'
    order by e.id
  loop
    msg := r.nome || ' abaixo de ' || r.lim || '%';
    select id into a_id from alertas where equipamento_id = r.id and tipo = 'toner_baixo' and mensagem = msg and resolvido_em is null limit 1;
    if found then update alertas set resolvido_em = now() where id = a_id; lembretes := lembretes + 1; else novos := novos + 1; end if;
    insert into alertas (equipamento_id, tipo, mensagem) values (r.id, 'toner_baixo', msg);
  end loop;
  update alertas al set resolvido_em = now()
  from equipamentos e
  where al.equipamento_id = e.id and e.id = any(ids) and al.tipo = 'toner_baixo' and al.resolvido_em is null and al.mensagem like '% abaixo de %'
    and (not e.alerta_toner or not exists (select 1 from suprimentos s where s.equipamento_id = e.id and s.percentual is not null and s.percentual >= 0
         and s.percentual < e.limite_toner and al.mensagem = s.nome || ' abaixo de ' || e.limite_toner || '%'));
  get diagnostics resolvidos = row_count;
  select count(distinct e.id) into imps
  from equipamentos e join suprimentos s on s.equipamento_id = e.id
  where e.id = any(ids) and e.ativo and e.monitorar and e.alerta_toner and s.percentual is not null and s.percentual >= 0 and s.percentual < e.limite_toner
    and s.nome !~* 'cilindro|drum|imaging|fotocondutor|photo ?conductor|\mopc\M|unidade de imagem|tambor';
  return json_build_object('impressoras', imps, 'novos', novos, 'lembretes', lembretes, 'resolvidos', resolvidos);
end $$;

revoke all on function public.toner_configurar(bigint[], boolean, int) from public, anon;
revoke all on function public.toner_avisar(bigint[]) from public, anon;
grant execute on function public.toner_configurar(bigint[], boolean, int) to authenticated;
grant execute on function public.toner_avisar(bigint[]) to authenticated;

-- 5) Correção: o aviso de alerta (toner, cilindro, troca) falhava com "column reference nome is ambiguous" desde a 025
--    (a variável "nome" colidia com usuarios.nome), e o alerta não era gravado. Variáveis renomeadas.
create or replace function public.alerta_notificar_cliente()
returns trigger language plpgsql security definer set search_path = public as $$
declare e equipamentos; v_nome text; v_cli text; v_titulo text;
begin
  select * into e from equipamentos where id = new.equipamento_id;
  if not found or not e.ativo or not e.monitorar then return new; end if;
  v_nome := coalesce(nullif(e.apelido, ''), e.modelo, 'Impressora') || coalesce(' · ' || nullif(e.setor, ''), '');
  v_titulo := case new.tipo when 'toner_baixo' then 'Toner baixo: ' when 'cilindro_baixo' then 'Cilindro no fim: '
                            when 'offline' then 'Impressora desligada: ' when 'troca' then 'Possível troca: ' else 'Impressora com erro: ' end;
  if new.tipo <> 'troca' then
    insert into notificacoes (user_id, tipo, titulo, texto, link)
    select u, case when new.tipo in ('toner_baixo', 'cilindro_baixo') then 'toner' else 'impressora' end, v_titulo || v_nome, new.mensagem, '#/equip?id=' || e.id
    from usuarios_do_cliente(e.cliente_id, case when new.tipo in ('toner_baixo', 'cilindro_baixo') then 'av_toner' else 'av_erros' end) u;
  end if;
  if new.tipo in ('toner_baixo', 'cilindro_baixo', 'troca') then
    select c.nome into v_cli from clientes c where c.id = e.cliente_id;
    insert into notificacoes (user_id, tipo, titulo, texto, link)
    select x.user_id, case when new.tipo = 'troca' then 'impressora' else 'toner' end, v_titulo || v_nome, coalesce(v_cli || ' · ', '') || new.mensagem,
           case when new.tipo = 'troca' then '#/equipamentos' else '#/equip?id=' || e.id end
    from usuarios x where x.user_id in (select public.usuarios_com_perm(case when new.tipo = 'troca' then 'equipamentos.editar' else 'equipamentos.ver' end));
  end if;
  return new;
end $$;
