-- AssisPrint 015: configuração do agente pelo painel (faixas de IP e impressoras ignoradas),
-- alertas de toner/cilindro por impressora e troca de impressora no mesmo IP.

-- Impressoras: monitorar ou não, alertas e troca
alter table equipamentos
  add column if not exists monitorar boolean not null default true,
  add column if not exists alerta_toner boolean not null default true,
  add column if not exists alerta_cilindro boolean not null default true,
  add column if not exists limite_toner smallint not null default 10 check (limite_toner between 1 and 50),
  add column if not exists limite_cilindro smallint not null default 10 check (limite_cilindro between 1 and 50),
  add column if not exists substitui_id bigint references equipamentos(id) on delete set null,
  add column if not exists ip_conferido text;   -- "não é troca": IP já conferido pela equipe

-- Agente de cada computador: faixa principal (a rede do próprio computador) + faixas extras
alter table agente_tokens
  add column if not exists redes text[] not null default '{}',          -- redes que o agente encontrou nas placas dele
  add column if not exists usar_principal boolean not null default true, -- procurar na rede do próprio computador
  add column if not exists faixas text[] not null default '{}',         -- faixas extras (outras lojas / VLANs)
  add column if not exists config_em timestamptz;

-- Admin altera a configuração do agente (o hash do token continua invisível ao navegador)
create or replace function configurar_agente(t bigint, principal boolean, extras text[])
returns void language plpgsql security definer set search_path = public as $$
declare f text;
begin
  if not eh_admin() then raise exception 'Somente administradores configuram o agente'; end if;
  foreach f in array coalesce(extras, '{}') loop
    if f !~ '^\d{1,3}\.\d{1,3}\.\d{1,3}\.(\d{1,3}(-\d{1,3})?|0/24)$' then
      raise exception 'Faixa de IP inválida: %. Use 192.168.1.1-254, 192.168.1.0/24 ou um IP.', f;
    end if;
  end loop;
  update agente_tokens set usar_principal = principal, faixas = coalesce(extras, '{}'), config_em = now() where id = t;
end $$;
revoke all on function configurar_agente(bigint, boolean, text[]) from public, anon;
grant execute on function configurar_agente(bigint, boolean, text[]) to authenticated;

-- Confirma a troca: a antiga sai do contrato e a nova herda nome, setor, nº do ativo, valores e alertas
create or replace function confirmar_troca(antiga bigint, nova bigint)
returns void language plpgsql security definer set search_path = public as $$
declare a equipamentos; n equipamentos;
begin
  if not eh_admin() then raise exception 'Somente administradores confirmam trocas'; end if;
  select * into a from equipamentos where id = antiga for update;
  select * into n from equipamentos where id = nova for update;
  if a.id is null or n.id is null or a.cliente_id <> n.cliente_id then raise exception 'Impressoras inválidas para troca'; end if;
  update equipamentos set ativo = false, numero_ativo = null, ip_conferido = null,
    observacoes = trim(coalesce(observacoes || E'\n', '') || 'Substituída em ' || to_char(now() at time zone 'America/Manaus', 'DD/MM/YYYY')
      || ' pela série ' || coalesce(n.serie, '—') || ' (IP ' || coalesce(a.ip, '—') || ')'),
    ip = null
  where id = a.id;
  update equipamentos set substitui_id = a.id, ip_conferido = null,
    apelido = coalesce(a.apelido, n.apelido), setor = coalesce(a.setor, n.setor), numero_ativo = coalesce(a.numero_ativo, n.numero_ativo),
    valor_mensal = a.valor_mensal, valor_pagina_pb = a.valor_pagina_pb, valor_pagina_cor = a.valor_pagina_cor,
    alerta_toner = a.alerta_toner, alerta_cilindro = a.alerta_cilindro, limite_toner = a.limite_toner, limite_cilindro = a.limite_cilindro,
    instalada_em = coalesce(n.instalada_em, current_date),
    observacoes = trim(coalesce(n.observacoes || E'\n', '') || 'Entrou no lugar da série ' || coalesce(a.serie, '—') || ' em ' || to_char(now() at time zone 'America/Manaus', 'DD/MM/YYYY'))
  where id = n.id;
  update alertas set resolvido_em = now() where resolvido_em is null and (equipamento_id = a.id or (equipamento_id = n.id and tipo = 'troca'));
end $$;
revoke all on function confirmar_troca(bigint, bigint) from public, anon;
grant execute on function confirmar_troca(bigint, bigint) to authenticated;

-- Alertas de toner e cilindro também chegam ao sino dos administradores
create or replace function alerta_notificar_cliente()
returns trigger language plpgsql security definer set search_path = public as $$
declare e equipamentos; nome text; cli text; titulo text;
begin
  select * into e from equipamentos where id = new.equipamento_id;
  if not found or not e.ativo or not e.monitorar then return new; end if;
  nome := coalesce(nullif(e.apelido, ''), e.modelo, 'Impressora') || coalesce(' · ' || nullif(e.setor, ''), '');
  titulo := case new.tipo when 'toner_baixo' then 'Toner baixo: ' when 'cilindro_baixo' then 'Cilindro no fim: '
                          when 'offline' then 'Impressora desligada: ' when 'troca' then 'Possível troca: ' else 'Impressora com erro: ' end;
  if new.tipo <> 'troca' then
    insert into notificacoes (user_id, tipo, titulo, texto, link)
    select u, case when new.tipo in ('toner_baixo', 'cilindro_baixo') then 'toner' else 'impressora' end, titulo || nome, new.mensagem, '#/equip?id=' || e.id
    from usuarios_do_cliente(e.cliente_id, case when new.tipo in ('toner_baixo', 'cilindro_baixo') then 'av_toner' else 'av_erros' end) u;
  end if;
  if new.tipo in ('toner_baixo', 'cilindro_baixo', 'troca') then
    select c.nome into cli from clientes c where c.id = e.cliente_id;
    insert into notificacoes (user_id, tipo, titulo, texto, link)
    select x.user_id, case when new.tipo = 'troca' then 'impressora' else 'toner' end, titulo || nome, coalesce(cli || ' · ', '') || new.mensagem,
           case when new.tipo = 'troca' then '#/equipamentos' else '#/equip?id=' || e.id end
    from usuarios x where x.ativo and x.papel = 'admin';
  end if;
  return new;
end $$;
